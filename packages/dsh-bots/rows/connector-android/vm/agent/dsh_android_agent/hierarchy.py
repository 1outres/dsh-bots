import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from itertools import takewhile
from typing import Callable, Iterator, Optional

from .errors import unexpected_output

BOUNDS = re.compile(r"\[(-?\d{1,6}),(-?\d{1,6})\]\[(-?\d{1,6}),(-?\d{1,6})\]")
STATES = ("checkable", "checked", "clickable", "focused", "long-clickable", "password", "scrollable", "selected")
MEANINGFUL = set(STATES)
MASK = "\u2022"


@dataclass(frozen=True)
class Rect:
    x: int
    y: int
    w: int
    h: int

    def center(self) -> tuple[int, int]:
        return self.x + self.w // 2, self.y + self.h // 2


@dataclass(frozen=True)
class Identity:
    package: str
    cls: str
    resource_id: str
    text: str
    name: str
    rect: Rect


@dataclass
class Element:
    identity: Identity
    states: tuple[str, ...]
    content: Optional[str]
    children: list["Element"] = field(default_factory=list)

    @property
    def role(self) -> str:
        return self.identity.cls.rpartition(".")[2]

    @property
    def text(self) -> str:
        return self.identity.text

    @property
    def shown(self) -> bool:
        i = self.identity
        return i.rect.w > 0 and i.rect.h > 0 and bool(i.text or i.name or MEANINGFUL.intersection(self.states))


@dataclass(frozen=True)
class TreeLimits:
    max_nodes: int = 150
    max_depth: int = 24


@dataclass
class Node:
    id: str
    element: Element
    children: list["Node"] = field(default_factory=list)
    omitted: int = 0


@dataclass
class Tree:
    nodes: list[Node]
    omitted: int


@dataclass(frozen=True)
class Query:
    role: Optional[str] = None
    name: Optional[str] = None
    text: Optional[str] = None
    resource_id: Optional[str] = None
    states: tuple[str, ...] = ()

    def matches(self, element: Element) -> bool:
        i = element.identity
        return ((self.role is None or element.role == self.role)
                and (self.name is None or self.name.lower() in i.name.lower())
                and (self.text is None or self.text.lower() in f"{i.text}\n{i.name}".lower())
                and (self.resource_id is None or self.resource_id in i.resource_id)
                and set(self.states).issubset(element.states))


def parse(text: str) -> list[Element]:
    if "<!DOCTYPE" in text:
        raise unexpected_output("the UI hierarchy has a document type")
    try:
        root = ET.fromstring(text)
    except ET.ParseError as error:
        raise unexpected_output(f"the UI hierarchy is not XML: {error}")
    if root.tag != "hierarchy":
        raise unexpected_output(f"the UI hierarchy starts with <{root.tag[:40]}>")
    return [_element(node) for node in root.findall("node")]


def _content(node: ET.Element, password: bool) -> Optional[str]:
    text = node.get("text", "")
    if text in ("", node.get("hint")):
        return ""
    if password and set(text) != {MASK}:
        return None
    return text


def _element(node: ET.Element) -> Element:
    bounds = BOUNDS.fullmatch(node.get("bounds", ""))
    if bounds is None:
        raise unexpected_output("an element of the UI hierarchy has no bounds")
    x0, y0, x1, y1 = (int(value) for value in bounds.groups())
    states = [state for state in STATES if node.get(state) == "true"]
    if node.get("enabled") == "false":
        states.insert(0, "disabled")
    return Element(
        Identity(
            package=node.get("package", ""),
            cls=node.get("class", ""),
            resource_id=node.get("resource-id", ""),
            text="" if "password" in states else node.get("text", ""),
            name=node.get("content-desc", ""),
            rect=Rect(x0, y0, max(0, x1 - x0), max(0, y1 - y0)),
        ),
        tuple(states),
        _content(node, "password" in states),
        [_element(child) for child in node.findall("node")],
    )


def walk(elements: list[Element]) -> Iterator[Element]:
    for element in elements:
        yield element
        yield from walk(element.children)


def _folded(elements: list[Element]) -> Iterator[Element]:
    for element in elements:
        if element.shown:
            yield element
        else:
            yield from _folded(element.children)


def _size(element: Element) -> int:
    return sum(1 for each in walk([element]) if each.shown)


def build(roots: list[Element], snapshot, limits: TreeLimits, fits: Callable[[Element, int], bool]) -> Tree:
    def level(elements: list[Element], depth: int) -> Tree:
        tree = Tree([], 0)
        for element in _folded(elements):
            if depth >= limits.max_depth or snapshot.count >= limits.max_nodes or not fits(element, depth):
                tree.omitted += _size(element)
                continue
            node = Node(snapshot.add(element), element)
            below = level(element.children, depth + 1)
            node.children, node.omitted = below.nodes, below.omitted
            tree.nodes.append(node)
        return tree

    return level(roots, 0)


def search(roots: list[Element], query: Query, limit: int, fits: Callable[[Element, int], bool]) -> tuple[list[Element], bool]:
    found = [element for element in walk(roots) if element.shown and query.matches(element)]
    kept = list(takewhile(lambda element: fits(element, 0), found[:limit]))
    return kept, len(found) > len(kept)

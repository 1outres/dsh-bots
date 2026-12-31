from dataclasses import dataclass, field
from itertools import takewhile
from typing import Callable, Iterator, Optional

from .errors import unexpected_output

STATES = ("disabled", "checkable", "checked", "clickable", "focused", "long-clickable", "password", "scrollable", "selected")
MEANINGFUL = set(STATES) - {"disabled"}
TEXTS = ("package", "class", "id", "text", "name")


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


def parse(nodes) -> list[Element]:
    if not isinstance(nodes, list):
        raise unexpected_output("the screen is not a list of elements")
    roots: list[Element] = []
    open_elements: list[Element] = []
    for node in nodes:
        depth, element = _element(node)
        if depth > len(open_elements):
            raise unexpected_output("an element of the screen has no parent")
        del open_elements[depth:]
        (open_elements[-1].children if open_elements else roots).append(element)
        open_elements.append(element)
    return roots


def _element(node) -> tuple[int, Element]:
    if not isinstance(node, dict):
        raise unexpected_output("an element of the screen is not an object")
    texts = [node.get(key) for key in TEXTS]
    bounds, states, depth = node.get("bounds"), node.get("states"), node.get("depth")
    if not all(isinstance(text, str) for text in texts):
        raise unexpected_output("an element of the screen has no texts")
    if not isinstance(bounds, list) or len(bounds) != 4 or not all(type(edge) is int for edge in bounds):
        raise unexpected_output("an element of the screen has no bounds")
    if not isinstance(states, list) or not all(state in STATES for state in states):
        raise unexpected_output("an element of the screen has unknown states")
    if type(depth) is not int or depth < 0:
        raise unexpected_output("an element of the screen has no depth")
    package, cls, resource_id, text, name = texts
    x0, y0, x1, y1 = bounds
    rect = Rect(x0, y0, max(0, x1 - x0), max(0, y1 - y0))
    return depth, Element(Identity(package, cls, resource_id, "" if "password" in states else text, name, rect), tuple(states))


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

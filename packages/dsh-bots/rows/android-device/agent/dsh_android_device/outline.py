from typing import Optional

from .hierarchy import Element, Rect

MAX_ELEMENTS = 150
MAX_LABEL = 200
PRESSABLE = {"clickable", "long-clickable", "checkable"}


def describe(roots: list[Element]) -> dict:
    listed: list[dict] = []
    for described in (_described(element) for root in roots for element in _listed(root, False)):
        if described not in listed:
            listed.append(described)
    return {"elements": listed[:MAX_ELEMENTS], "omitted": max(0, len(listed) - MAX_ELEMENTS)}


def find(roots: list[Element], role: str, label: str, rect: Rect) -> Optional[Element]:
    for root in roots:
        for element in _listed(root, False):
            if (element.role, _label(element), element.identity.rect) == (role, label, rect):
                return element
    return None


def can_press(element: Element) -> bool:
    return _pressable(element) and "disabled" not in element.states


def _listed(element: Element, spoken_for: bool):
    pressable = _pressable(element)
    if element.shown and (pressable or "password" in element.states or (_own_label(element) and not spoken_for)):
        yield element
    for child in element.children:
        yield from _listed(child, pressable or spoken_for)


def _described(element: Element) -> dict:
    rect = element.identity.rect
    return {"role": element.role, "label": _label(element),
            "states": list(element.states), "rect": [rect.x, rect.y, rect.w, rect.h]}


def _label(element: Element) -> str:
    label = _own_label(element) or ", ".join(_labels_inside(element))
    return label if len(label) <= MAX_LABEL else label[:MAX_LABEL] + "…"


def _labels_inside(element: Element):
    for child in element.children:
        if _pressable(child):
            continue
        if child.shown and _own_label(child):
            yield _own_label(child)
        yield from _labels_inside(child)


def _pressable(element: Element) -> bool:
    return not PRESSABLE.isdisjoint(element.states)


def _own_label(element: Element) -> str:
    return element.text or element.identity.name

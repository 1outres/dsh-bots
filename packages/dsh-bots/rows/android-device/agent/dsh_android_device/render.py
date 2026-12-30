import json

from .hierarchy import Element, Node, Tree
from .limits import MAX_RENDERED_CHARS

NODE_OVERHEAD = 120


def _cut(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit] + "…"


def line(node: Node, max_text: int, geometry: bool) -> str:
    i = node.element.identity
    parts = [f"[{node.id}]", _cut(node.element.role, max_text)]
    if i.name:
        parts.append(json.dumps(_cut(i.name, max_text), ensure_ascii=False))
    if i.text:
        parts.append("text=" + json.dumps(_cut(i.text, max_text), ensure_ascii=False))
    if i.resource_id:
        parts.append(f"id={_cut(i.resource_id, max_text)}")
    parts.extend(node.element.states)
    if geometry:
        parts.append(f"@{i.rect.x},{i.rect.y},{i.rect.w}x{i.rect.h}")
    return " ".join(parts)


class Room:
    def __init__(self, max_text: int):
        self._max_text = max_text
        self._left = MAX_RENDERED_CHARS

    def take(self, element: Element, depth: int) -> bool:
        node = Node("", element)
        size = max(len(line(node, self._max_text, True)),
                   len(json.dumps(as_item(node, self._max_text, True), ensure_ascii=False)))
        cost = size + NODE_OVERHEAD + 4 * depth
        if cost > self._left:
            return False
        self._left -= cost
        return True


def as_lines(tree: Tree, max_text: int, geometry: bool) -> str:
    out: list[str] = []

    def level(nodes: list[Node], omitted: int, depth: int):
        for node in nodes:
            out.append("  " * depth + line(node, max_text, geometry))
            level(node.children, node.omitted, depth + 1)
        if omitted:
            out.append("  " * depth + f"… {omitted} more not shown")

    level(tree.nodes, tree.omitted, 0)
    return "\n".join(out)


def as_item(node: Node, max_text: int, geometry: bool) -> dict:
    i = node.element.identity
    item: dict = {"id": node.id, "role": _cut(node.element.role, max_text)}
    for key, value in (("name", i.name), ("text", i.text), ("resource_id", i.resource_id)):
        if value:
            item[key] = _cut(value, max_text)
    if node.element.states:
        item["states"] = list(node.element.states)
    if geometry:
        item["rect"] = [i.rect.x, i.rect.y, i.rect.w, i.rect.h]
    if node.children:
        item["children"] = [as_item(child, max_text, geometry) for child in node.children]
    if node.omitted:
        item["omitted"] = node.omitted
    return item


def as_dict(tree: Tree, max_text: int, geometry: bool) -> dict:
    return {"elements": [as_item(node, max_text, geometry) for node in tree.nodes], "omitted": tree.omitted}

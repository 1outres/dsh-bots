import sys
import unittest

sys.path[:0] = sys.argv.pop(1).split(":")

from dsh_android_device import hierarchy, render
from dsh_android_device.errors import RpcError
from dsh_android_device.snapshots import SnapshotStore

XML = """<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
<node text="" resource-id="" class="android.widget.FrameLayout" package="com.x" content-desc="" enabled="true" bounds="[0,0][1080,2400]">
<node text="" resource-id="com.x:id/list" class="androidx.recyclerview.widget.RecyclerView" package="com.x" content-desc="" enabled="true" scrollable="true" bounds="[0,200][1080,2400]">
<node text="Wi-Fi &quot;home&quot;" resource-id="" class="android.widget.TextView" package="com.x" content-desc="" enabled="true" clickable="true" bounds="[0,200][1080,400]" />
<node text="hunter2" resource-id="com.x:id/pw" class="android.widget.EditText" package="com.x" content-desc="Password" enabled="false" password="true" focused="true" bounds="[0,400][1080,600]" />
<node text="gone" resource-id="" class="android.widget.TextView" package="com.x" content-desc="" enabled="true" bounds="[0,0][0,0]" />
</node></node></hierarchy>"""


def build(limits=hierarchy.TreeLimits()):
    snapshot = SnapshotStore("a1b2c3").create()
    return hierarchy.build(hierarchy.parse(XML), snapshot, limits, lambda *_: True), snapshot


class HierarchyTest(unittest.TestCase):
    def test_folds_plain_containers_and_drops_empty_areas(self):
        tree, snapshot = build()
        self.assertEqual(render.as_lines(tree, 80, False), "\n".join([
            "[a1b2c3-1:1] RecyclerView id=com.x:id/list scrollable",
            '  [a1b2c3-1:2] TextView text="Wi-Fi \\"home\\"" clickable',
            '  [a1b2c3-1:3] EditText "Password" id=com.x:id/pw disabled focused password',
        ]))
        self.assertEqual(snapshot.count, 3)

    def test_never_shows_a_password(self):
        tree, _ = build()
        self.assertNotIn("hunter2", render.as_lines(tree, 80, True) + repr(render.as_dict(tree, 80, True)))

    def test_says_what_the_budget_left_out(self):
        tree, _ = build(hierarchy.TreeLimits(max_nodes=2))
        self.assertTrue(render.as_lines(tree, 80, False).endswith("  … 1 more not shown"))
        tree, _ = build(hierarchy.TreeLimits(max_depth=1))
        self.assertTrue(render.as_lines(tree, 80, False).endswith("  … 2 more not shown"))

    def test_cuts_long_texts_and_adds_geometry(self):
        tree, _ = build()
        lines = render.as_lines(tree, 8, True).split("\n")
        self.assertEqual(lines[1], '  [a1b2c3-1:2] TextView text="Wi-Fi \\"h…" clickable @0,200,1080x200')
        self.assertEqual(render.as_dict(tree, 8, True)["elements"][0]["children"][0]["rect"], [0, 200, 1080, 200])

    def test_finds_by_every_given_property(self):
        roots = hierarchy.parse(XML)
        found, truncated = hierarchy.search(roots, hierarchy.Query(role="TextView", text="wi-fi"), 20, lambda *_: True)
        self.assertEqual([e.text for e in found], ['Wi-Fi "home"'])
        self.assertFalse(truncated)
        self.assertEqual(hierarchy.search(roots, hierarchy.Query(resource_id="com.x:id/pw", states=("clickable",)), 20, lambda *_: True)[0], [])
        self.assertTrue(hierarchy.search(roots, hierarchy.Query(resource_id="com.x"), 1, lambda *_: True)[1])

    def test_keeps_what_a_field_holds_apart_from_its_hint_and_never_a_password(self):
        for attributes, content in (('text="Search" hint="Search"', ""), ('text="" hint="Search"', ""), ('text="ab" hint="Search"', "ab"),
                                    ('text="" hint="Password" password="true"', ""), ('text="\u2022\u2022" password="true"', "\u2022\u2022"),
                                    ('text="hunter2" password="true"', None)):
            field = hierarchy.parse(f'<hierarchy><node {attributes} bounds="[0,0][9,9]"/></hierarchy>')[0]
            self.assertEqual(field.content, content)
            self.assertNotIn("hunter2", repr(field))

    def test_refuses_what_is_not_a_hierarchy(self):
        for text in ("", "<html/>", "<!DOCTYPE x><hierarchy/>", "<hierarchy><node bounds='x'/></hierarchy>"):
            with self.assertRaises(RpcError) as caught:
                hierarchy.parse(text)
            self.assertEqual(caught.exception.code, "unexpected_output")


class SnapshotTest(unittest.TestCase):
    def test_keeps_the_latest_snapshots_only(self):
        store = SnapshotStore("a1b2c3", kept=2)
        ids = [store.create().add(name) for name in ("a", "b", "c")]
        self.assertEqual(store.resolve(ids[2]), "c")
        for element_id in (ids[0], "9:9", "x"):
            with self.assertRaises(RpcError) as caught:
                store.resolve(element_id)
            self.assertEqual(caught.exception.code, "stale_element")


unittest.main()

import os
import sys
import unittest

sys.path.insert(0, sys.argv.pop(1))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from dsh_android_agent import hierarchy, text_entry
from dsh_android_agent.adb import Adb
from dsh_android_agent.commands import Result
from dsh_android_agent.errors import RpcError
from fakes import Commands, Field

POC_TEXT = "The quick brown fox 12345 <a> | * end"


def enter(field, text, read=None):
    commands = Commands({"shell input ": field.input})
    text_entry.enter(Adb(commands, "adb"), read or (lambda: hierarchy.parse(field.xml())), text)


class TextEntryTest(unittest.TestCase):
    def refuses(self, code, field, text, read=None):
        with self.assertRaises(RpcError) as caught:
            enter(field, text, read)
        self.assertEqual(caught.exception.code, code)
        self.assertNotIn(text, caught.exception.message)
        return caught.exception.message

    def test_types_the_long_text_android_cut_off_in_the_poc(self):
        for field in (Field(hint="Search settings"), Field("before "), Field(password=True)):
            start = field.content
            enter(field, POC_TEXT)
            self.assertEqual(field.content, start + POC_TEXT)

    def test_never_reports_success_when_android_drops_characters(self):
        for field in (Field(hint="Search settings", seconds_per_key=3), Field("x", seconds_per_key=3),
                      Field(password=True, seconds_per_key=3), Field("hello", seconds_per_key=11)):
            message = self.refuses("text_unconfirmed", field, "hello world")
            self.assertIn("android_tree", message)

    def test_is_not_deceived_by_what_the_field_showed_before(self):
        for field, text in ((Field(hint="abcd", seconds_per_key=11), "abcd"),
                            (Field("abab", seconds_per_key=11), "ab"),
                            (Field(hint="Password", password=True, seconds_per_key=11), "12345678")):
            self.refuses("text_unconfirmed", field, text)

    def test_counts_every_character_of_a_password_that_is_not_empty(self):
        for before, after in ((2, 5), (5, 5), (2, 6), (2, 8)):
            screens = [Field("x" * before, password=True).xml(), Field("x" * after, password=True).xml()]
            self.refuses("text_unconfirmed", Field(password=True), "abcde", lambda: hierarchy.parse(screens.pop(0)))
        field = Field("xy", password=True)
        enter(field, "abcde")
        self.assertEqual(field.content, "xyabcde")

    def test_accepts_text_that_went_into_the_middle_or_replaced_everything(self):
        for before, after in (("ad", "abcd"), ("old text", "bc"), ("", "bc")):
            field = Field(before)
            screens = [field.xml(), Field(after).xml()]
            enter(field, "bc", lambda: hierarchy.parse(screens.pop(0)))

    def test_does_not_take_a_changed_text_for_the_typed_one(self):
        for after in ("BC", "bc.com", "b"):
            screens = [Field().xml(), Field(after).xml()]
            self.refuses("text_unconfirmed", Field(), "bc", lambda: hierarchy.parse(screens.pop(0)))

    def test_types_nothing_without_a_focused_text_field(self):
        unfocused = Field()
        unfocused.focused = False
        for field in (unfocused, Field(cls="androidx.recyclerview.widget.RecyclerView")):
            for text in ("hello", "\n", "\nabc", "\n\n"):
                self.assertIn("nothing was typed", self.refuses("no_text_field", field, text))
            self.assertEqual(field.sent, [])

    def test_checks_the_field_before_every_enter_and_says_what_was_entered(self):
        for text, sent in (("ab\n\ncd", ["input text ab", "input keyevent KEYCODE_ENTER"]),
                           ("ab\ncd", ["input text ab", "input keyevent KEYCODE_ENTER"])):
            field = Field()

            def leaving():
                field.focused = "input keyevent KEYCODE_ENTER" not in field.sent
                return hierarchy.parse(field.xml())

            self.assertIn("line 2: ", message := self.refuses("no_text_field", field, text, leaving))
            self.assertIn("1 before it", message)
            self.assertEqual(field.sent, sent)

    def test_does_not_confirm_when_another_field_or_none_is_focused_afterwards(self):
        field = Field()

        def moved():
            shown = field.xml()
            return hierarchy.parse(shown.replace("p:id/f", "p:id/g") if field.sent else shown)

        self.refuses("text_unconfirmed", field, "hello", moved)

    def test_does_not_confirm_when_the_screen_cannot_be_read_afterwards(self):
        field = Field()

        def unreadable():
            if field.sent:
                raise RpcError("ui_not_idle", "the screen keeps changing")
            return hierarchy.parse(field.xml())

        self.refuses("text_unconfirmed", field, "hello", unreadable)

    def test_confirms_every_line_before_it_presses_enter(self):
        field = Field()
        enter(field, "ab\n\ncd\n")
        self.assertEqual(field.sent, ["input text ab", "input keyevent KEYCODE_ENTER", "input keyevent KEYCODE_ENTER",
                                      "input text cd", "input keyevent KEYCODE_ENTER"])
        slow = Field(seconds_per_key=11)
        self.refuses("text_unconfirmed", slow, "ab\ncd")
        self.assertEqual(slow.sent, ["input text ab"])

    def test_quotes_for_the_shell_and_splits_a_real_percent_s(self):
        field = Field()
        enter(field, "it's 9%s $H;`x`\"\\")
        self.assertEqual(field.sent[:3], ["input text 'it'\"'\"'s'", "input text %s9%", "input text 's%s$H'"])
        failing = Adb(Commands({"shell input ": Result(1, b"", "sh: hell: not found")}), "adb")
        with self.assertRaises(RpcError) as caught:
            text_entry.enter(failing, lambda: hierarchy.parse(Field().xml()), "hello")
        self.assertNotIn("hell", caught.exception.message)


unittest.main()

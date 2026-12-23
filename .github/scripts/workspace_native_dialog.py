"""Semantic control of only the installed Manus process's two native dialogs."""
from pathlib import Path
import subprocess
import time

PICK = "Choose a folder for new Manus text files"
CONFIRM = "Confirm new text file in Manus"
TIMEOUT = 18


def until(probe):
    stop = time.monotonic() + TIMEOUT
    while time.monotonic() < stop:
        if result := probe():
            return result
        time.sleep(0.2)
    raise RuntimeError("Expected app-owned dialog/control was not available")


def unique(items):
    if len(items) > 1:
        raise RuntimeError("Native dialog/control was ambiguous; nothing was clicked")
    return items[0] if items else None


class GtkDialogs:
    def __init__(self, pid, executable):
        import gi
        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi
        Atspi.init()
        self.at = Atspi
        self.pid = pid
        self.executable = executable.resolve(strict=True)
        self.verify_process()

    def verify_process(self):
        if Path(f"/proc/{self.pid}/exe").resolve(strict=True) != self.executable:
            raise RuntimeError("The native dialogue's process does not match the installed binary")

    def children(self, node):
        return [child for i in range(min(node.get_child_count(), 128))
                if (child := node.get_child_at_index(i)) is not None]

    def visible(self, node):
        return node.get_state_set().contains(self.at.StateType.SHOWING)

    def dialog(self, title):
        self.verify_process()
        desktop = self.at.get_desktop(0)
        app = unique([app for app in self.children(desktop) if app.get_process_id() == self.pid])
        if app is None:
            return None
        dialogs = [node for node in self.children(app)
                   if node.get_name() == title and self.visible(node)
                   and node.get_role() in {self.at.Role.DIALOG, self.at.Role.FILE_CHOOSER, self.at.Role.ALERT}]
        return unique(dialogs)

    def controls(self, root, names, roles):
        queue = [root]
        found = []
        for _ in range(384):
            if not queue:
                return found
            obj = queue.pop(0)
            if self.visible(obj) and obj.get_process_id() == self.pid and obj.get_role() in roles and (not names or obj.get_name() in names):
                found.append(obj)
            queue.extend(self.children(obj))
        raise RuntimeError("Native dialog accessibility tree exceeded its bound")

    def press(self, control):
        self.verify_process()
        if control.get_process_id() != self.pid or not self.visible(control):
            raise RuntimeError("Native control no longer belongs to the visible Manus dialog")
        action = control.get_action_iface()
        if action is None:
            raise RuntimeError("Native control has no semantic action")
        index = unique([i for i in range(action.get_n_actions())
                        if action.get_action_name(i).lower() in {"click", "press", "activate"}])
        if index is None or not action.do_action(index):
            raise RuntimeError("Native semantic action did not finish")

    def pick(self, target):
        dialog = until(lambda: self.dialog(PICK))
        roles = {self.at.Role.TEXT, self.at.Role.ENTRY}
        entry = unique([node for node in self.controls(dialog, {"Location", "Name", "File name", "Browse Files"}, roles)
                        if node.get_editable_text_iface() is not None])
        if entry is not None:
            if not entry.get_editable_text_iface().set_text_contents(str(target)):
                raise RuntimeError("The exact disposable folder path could not be entered")
        else:
            # App starts with a disposable HOME. Select only the uniquely named
            # fixture directory, optionally from this chooser's own Home entry.
            rows = {self.at.Role.TABLE_CELL, self.at.Role.TREE_ITEM, self.at.Role.LIST_ITEM}
            def fixture_row():
                panel = self.dialog(PICK)
                return unique(self.controls(panel, {target.name}, rows)) if panel is not None else None
            cell = fixture_row()
            if cell is None:
                home = unique(self.controls(dialog, {"Home"}, rows | {self.at.Role.PUSH_BUTTON}))
                if home is None:
                    raise RuntimeError("No owned path field or Home entry; no desktop-input fallback")
                self.press(home)
                cell = until(fixture_row)
            for _ in range(4):
                parent = cell.get_parent()
                if parent is None or parent.get_role() in {self.at.Role.DIALOG, self.at.Role.FILE_CHOOSER}:
                    raise RuntimeError("The exact fixture directory was not selectable")
                if (selected := parent.get_selection_iface()) is not None:
                    if not selected.select_child(cell.get_index_in_parent()):
                        raise RuntimeError("The exact fixture directory could not be selected")
                    break
                cell = parent
            else:
                raise RuntimeError("The folder selection control was not identified")
        current = until(lambda: self.dialog(PICK))
        self.press(until(lambda: unique(self.controls(current, {"Select", "Open"}, {self.at.Role.PUSH_BUTTON}))))

    def confirm(self, target, content, yes):
        dialog = until(lambda: self.dialog(CONFIRM))
        labels = self.controls(dialog, set(), {self.at.Role.LABEL, self.at.Role.TEXT})
        expected_lines = [line for line in content.splitlines() if line]
        if not any(str(target) in (label.get_name() or "").splitlines()
                   and all(line in (label.get_name() or "").splitlines() for line in expected_lines) for label in labels):
            raise RuntimeError("Native confirmation did not show the expected exact destination and text")
        button = "Yes" if yes else "No"
        self.press(until(lambda: unique(self.controls(dialog, {button}, {self.at.Role.PUSH_BUTTON}))))

    def assert_none(self):
        if self.dialog(PICK) is not None or self.dialog(CONFIRM) is not None:
            raise RuntimeError("Unexpected ownership-verified Manus dialog")


class WindowsDialogs:
    def __init__(self, pid, executable):
        self.pid = pid
        self.executable = executable.resolve(strict=True)
        self.script = Path(__file__).with_name("workspace-native-dialog.ps1").resolve()

    def run(self, action, target=None, content=None):
        args = ["powershell.exe", "-NoProfile", "-NonInteractive", "-File", str(self.script),
                "-OwnerPid", str(self.pid), "-InstalledExe", str(self.executable), "-Action", action]
        if target is not None:
            args += ["-Target", str(target)]
        if content is not None:
            args += ["-Text", content]
        subprocess.run(args, check=True, timeout=28, stdout=subprocess.DEVNULL)

    def pick(self, target):
        self.run("pick", target)

    def confirm(self, target, content, yes):
        self.run("yes" if yes else "no", target, content)

    def assert_none(self):
        self.run("assert-none")

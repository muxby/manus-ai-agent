"""Semantic control of only the installed Manus process's two native dialogs."""
import os
from pathlib import Path
import subprocess
import time

PICK = "Choose a folder for new Manus text files"
CONFIRM = "Confirm new text file in Manus"
TIMEOUT = 18


class NativeDialogError(RuntimeError):
    """The category is a fixed local identifier safe to retain in CI."""
    def __init__(self, category):
        self.category = category
        super().__init__(category)


def until(probe, category):
    stop = time.monotonic() + TIMEOUT
    while time.monotonic() < stop:
        if result := probe():
            return result
        time.sleep(0.2)
    raise NativeDialogError(category)


def unique(items):
    if len(items) > 1:
        raise NativeDialogError("ambiguous-native-dialog-or-control")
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
            raise NativeDialogError("installed-executable-identity-mismatch")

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
        raise NativeDialogError("native-accessibility-tree-limit")

    def press(self, control):
        self.verify_process()
        if control.get_process_id() != self.pid or not self.visible(control):
            raise NativeDialogError("native-control-owner-or-visibility-changed")
        action = control.get_action_iface()
        if action is None:
            raise NativeDialogError("missing-native-semantic-action")
        index = unique([i for i in range(action.get_n_actions())
                        if action.get_action_name(i).lower() in {"click", "press", "activate"}])
        if index is None or not action.do_action(index):
            raise NativeDialogError("native-semantic-action-rejected")

    def named_location_entry(self, node):
        names = {(node.get_name() or "").strip().rstrip(":").casefold()}
        for relation in node.get_relation_set() or []:
            if relation.get_relation_type() == self.at.RelationType.LABELLED_BY:
                for idx in range(min(relation.get_n_targets(), 4)):
                    if (label := relation.get_target(idx)) is not None and label.get_process_id() == self.pid:
                        names.add((label.get_name() or "").strip().rstrip(":").casefold())
        return bool(names & {"location", "file name", "name"})

    def pick(self, target):
        home = Path(os.environ["HOME"]).resolve(strict=True)
        if target.parent != home or target != target.resolve(strict=True) or not target.name.startswith("manus-workspace-output-"):
            raise NativeDialogError("picker-target-outside-private-fixture")
        until(lambda: self.dialog(PICK), "owned-picker-not-visible")
        roles = {self.at.Role.TEXT, self.at.Role.ENTRY}
        rows = {self.at.Role.TABLE_CELL, self.at.Role.TREE_ITEM, self.at.Role.LIST_ITEM}

        def fixture_control():
            current = self.dialog(PICK)
            if current is None:
                return None
            entries = [node for node in self.controls(current, set(), roles)
                       if self.named_location_entry(node) and node.get_editable_text_iface() is not None]
            if (entry := unique(entries)) is not None:
                return ("entry", entry)
            if (row := unique(self.controls(current, {target.name}, rows))) is not None:
                return ("row", row)
            return None

        kind, control = until(fixture_control, "exact-fixture-location-control-not-visible")
        if kind == "entry":
            # Use the editable UI control belonging to the verified picker,
            # never a keyboard shortcut or typing into the current desktop focus.
            if control.get_process_id() != self.pid or not self.visible(control):
                raise NativeDialogError("owned-location-control-changed")
            component = control.get_component_iface()
            if component is None or not component.grab_focus():
                raise NativeDialogError("owned-location-entry-did-not-focus")
            if not control.get_editable_text_iface().set_text_contents(str(target)):
                raise NativeDialogError("exact-fixture-path-not-accepted")
            if control.get_text_iface().get_text(0, -1) != str(target):
                raise NativeDialogError("exact-fixture-path-not-visible")
        else:
            # The disposable picker starts in its CWD (private HOME). Select
            # only the uniquely named fixture row, not an arbitrary place.
            cell = control
            for _ in range(4):
                parent = cell.get_parent()
                if parent is None or parent.get_process_id() != self.pid or parent.get_role() in {self.at.Role.DIALOG, self.at.Role.FILE_CHOOSER}:
                    raise NativeDialogError("fixture-directory-row-not-selectable")
                index = cell.get_index_in_parent()
                if (table := parent.get_table_iface()) is not None:
                    # GTK's multi-column file view rejects the generic
                    # AtkSelection add-selection call. Use the exact cell's
                    # native table row on that same app-owned list instead.
                    row = table.get_row_at_index(index)
                    if row < 0 or not (table.is_row_selected(row) or table.add_row_selection(row)):
                        raise NativeDialogError("fixture-directory-table-row-rejected")
                    if not table.is_row_selected(row):
                        raise NativeDialogError("fixture-directory-table-row-not-selected")
                    break
                if (selected := parent.get_selection_iface()) is not None:
                    if not selected.select_child(index):
                        raise NativeDialogError("fixture-directory-selection-rejected")
                    break
                cell = parent
            else:
                raise NativeDialogError("fixture-directory-no-selection-control")
        current = until(lambda: self.dialog(PICK), "owned-picker-closed-before-selection")
        self.press(until(lambda: unique(self.controls(current, {"Select", "Open"}, {self.at.Role.PUSH_BUTTON})),
                         "owned-picker-select-button-not-visible"))

    def confirm(self, target, content, yes):
        dialog = until(lambda: self.dialog(CONFIRM), "owned-confirmation-not-visible")
        labels = self.controls(dialog, set(), {self.at.Role.LABEL, self.at.Role.TEXT})
        expected_lines = [line for line in content.splitlines() if line]
        if not any(str(target) in (label.get_name() or "").splitlines()
                   and all(line in (label.get_name() or "").splitlines() for line in expected_lines) for label in labels):
            raise NativeDialogError("native-confirmation-exact-target-or-text-mismatch")
        button = "Yes" if yes else "No"
        self.press(until(lambda: unique(self.controls(dialog, {button}, {self.at.Role.PUSH_BUTTON})),
                         "owned-confirmation-button-not-visible"))

    def assert_none(self):
        if self.dialog(PICK) is not None or self.dialog(CONFIRM) is not None:
            raise NativeDialogError("unexpected-app-owned-native-dialog")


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

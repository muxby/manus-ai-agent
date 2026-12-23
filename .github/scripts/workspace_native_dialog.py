"""Semantic control of only the installed Manus process's two native dialogs."""
import os
from pathlib import Path
import re
import subprocess
import time

PICK = "Choose a folder for new Manus text files"
CONFIRM = "Confirm new text file in Manus"
TIMEOUT = 18


class NativeDialogError(RuntimeError):
    """The category is a fixed local identifier safe to retain in CI."""
    def __init__(self, category):
        self.category = category
        self.evidence = {}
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

    def app_windows(self):
        self.verify_process()
        desktop = self.at.get_desktop(0)
        app = unique([app for app in self.children(desktop) if app.get_process_id() == self.pid])
        return [] if app is None else [node for node in self.children(app)
                                       if node.get_process_id() == self.pid and self.visible(node)]

    def dialog(self, title):
        return unique([node for node in self.app_windows()
                       if node.get_name() == title
                       and node.get_role() in {self.at.Role.DIALOG, self.at.Role.FILE_CHOOSER, self.at.Role.ALERT}])

    def confirmation_x11(self, evidence):
        """Read only X11 identity/foreground state. Never change window focus."""
        self.verify_process()
        tree = subprocess.check_output(["xwininfo", "-root", "-tree"], text=True, timeout=4)
        active = subprocess.check_output(["xprop", "-root", "_NET_ACTIVE_WINDOW"], text=True, timeout=4)
        current = re.search(r"window id # (0x[0-9a-fA-F]+)", active)
        current = int(current[1], 16) if current else None

        def windows(title):
            return re.findall(r'^\s*(0x[0-9a-fA-F]+) "' + re.escape(title) + r'"(?=[:\s]|$)', tree, re.M)

        def owned(window_id):
            info = subprocess.check_output(["xprop", "-id", window_id, "_NET_WM_PID"], text=True, timeout=4)
            pid = re.search(r"_NET_WM_PID\(CARDINAL\) = (\d+)", info)
            return pid is not None and int(pid[1]) == self.pid

        main = unique(windows("Manus Agent"))
        evidence["main_is_foreground"] = main is not None and int(main, 16) == current and owned(main)
        matches = windows(CONFIRM)
        evidence["exact_x11_title_present"] = bool(matches)
        handle = unique(matches)
        evidence["exact_x11_title_owned_by_manus"] = handle is not None and owned(handle)
        if not evidence["exact_x11_title_owned_by_manus"]:
            evidence["confirmation_is_viewable"] = False
            evidence["confirmation_is_foreground"] = False
            return None
        info = subprocess.check_output(["xwininfo", "-id", handle], text=True, timeout=4)
        evidence["confirmation_is_viewable"] = "Map State: IsViewable" in info
        evidence["confirmation_is_foreground"] = int(handle, 16) == current
        return handle if evidence["confirmation_is_viewable"] and evidence["confirmation_is_foreground"] else None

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
        expected = (
            "Create the new file below? Existing files cannot be overwritten.\n\n"
            f"{target}\n\n{len(content.encode('utf-8'))} UTF-8 bytes\n\n{content}"
        ).splitlines()
        evidence = {}

        def exact_confirmation():
            native_window = self.confirmation_x11(evidence)
            top_levels = self.app_windows()
            # GTK3 Warning can retain the default AT-SPI name when RFD sets the
            # X11 title afterwards. It is not accepted by that generic name:
            # exact foreground X11 identity + the complete owned accessibility
            # title/body/controls are all required.
            alerts = [node for node in top_levels
                      if (node.get_name() == CONFIRM and node.get_role() in {self.at.Role.ALERT, self.at.Role.DIALOG})
                      or (node.get_name() == "Warning" and node.get_role() == self.at.Role.ALERT)]
            evidence["a11y_exact_title_present"] = any(node.get_name() == CONFIRM for node in alerts)
            evidence["a11y_warning_role_present"] = any(node.get_name() == "Warning" for node in alerts)
            evidence["a11y_exact_primary"] = False
            evidence["a11y_exact_body"] = False
            evidence["a11y_both_exact_choice_buttons"] = False
            if native_window is None:
                return None

            matched = []
            for alert in alerts:
                labels = [node.get_name() or "" for node in self.controls(alert, set(), {self.at.Role.LABEL, self.at.Role.TEXT})]
                primary = CONFIRM in labels
                complete_body = any(label.splitlines() == expected for label in labels)
                evidence["a11y_exact_primary"] |= primary
                evidence["a11y_exact_body"] |= complete_body
                if not primary or not complete_body:
                    continue
                yes_button = unique(self.controls(alert, {"Yes"}, {self.at.Role.PUSH_BUTTON}))
                no_button = unique(self.controls(alert, {"No"}, {self.at.Role.PUSH_BUTTON}))
                if yes_button is not None and no_button is not None:
                    evidence["a11y_both_exact_choice_buttons"] = True
                    matched.append((native_window, yes_button if yes else no_button))
            return unique(matched)

        try:
            handle, button = until(exact_confirmation, "owned-exact-confirmation-not-ready")
            if self.confirmation_x11(evidence) != handle:
                raise NativeDialogError("owned-confirmation-lost-foreground")
            self.press(button)
        except NativeDialogError as error:
            error.evidence.update(evidence)
            raise
        except (OSError, subprocess.SubprocessError):
            error = NativeDialogError("native-confirmation-identity-probe-failed")
            error.evidence.update(evidence)
            raise error from None

    def assert_none(self):
        evidence = {}
        self.confirmation_x11(evidence)
        if (self.dialog(PICK) is not None or self.dialog(CONFIRM) is not None
                or evidence.get("exact_x11_title_owned_by_manus") and evidence.get("confirmation_is_viewable")):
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

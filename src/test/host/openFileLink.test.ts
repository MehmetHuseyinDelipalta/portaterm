import * as assert from "node:assert";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { type OpenFileLinkDeps, openFileLink } from "../../providers/openFileLink";

// A clicked path opens through `vscode.open`, because `showTextDocument` refuses
// binary files. The mock takes whatever it is given; only a real editor can say
// that a media file then opens, and that a text file still lands on its line.
suite("Opening a clicked file path", () => {
  let dir: string;

  const open = (file: string, line?: number, col?: number) => {
    const deps: OpenFileLinkDeps = {
      getInitialCwd: () => dir,
      getCurrentCwd: () => dir,
      workspaceFolders: undefined,
      stat: (uri) => vscode.workspace.fs.stat(uri),
      findFiles: async () => [],
      showWarning: vscode.window.showWarningMessage,
      openEditor: (uri, options) => vscode.commands.executeCommand("vscode.open", uri, options),
      showQuickPick: vscode.window.showQuickPick,
    };
    return openFileLink({ type: "openFile", path: path.join(dir, file), sessionId: "s", line, col }, deps);
  };

  const openTabLabels = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs.map((tab) => tab.label));

  setup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "portaterm-host-open-"));
  });

  teardown(async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("a binary file opens in a tab, which showTextDocument refuses", async () => {
    const file = path.join(dir, "voice.bin");
    fs.writeFileSync(file, Buffer.from([0, 1, 2, 0, 255, 0, 3, 0]));
    await assert.rejects(async () => vscode.window.showTextDocument(vscode.Uri.file(file)));

    await open("voice.bin");

    assert.ok(openTabLabels().includes("voice.bin"), `open tabs: ${openTabLabels().join(", ")}`);
  });

  test("an image opens in VS Code's own viewer", async () => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    fs.writeFileSync(path.join(dir, "dot.png"), Buffer.from(png, "base64"));

    await open("dot.png");

    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    assert.ok(input instanceof vscode.TabInputCustom, "expected the image preview, a custom editor");
    assert.strictEqual(input.viewType, "imagePreview.previewEditor");
  });

  test("a text file opens at the clicked line and column", async () => {
    fs.writeFileSync(path.join(dir, "notes.txt"), "one\ntwo\nthree\nfour\n");

    await open("notes.txt", 3, 4);

    const editor = vscode.window.activeTextEditor;
    assert.strictEqual(path.basename(editor?.document.fileName ?? ""), "notes.txt");
    assert.deepStrictEqual([editor?.selection.active.line, editor?.selection.active.character], [2, 3]);
  });
});

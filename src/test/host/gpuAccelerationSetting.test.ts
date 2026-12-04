import * as assert from "node:assert";
import * as vscode from "vscode";

// `portaterm.gpuAcceleration` as a real editor registers it. The mock-backed
// tests read package.json as JSON; only a real host shows that VS Code accepted
// the contribution — a malformed schema is dropped silently, and then the
// setting has no default and no choices in the Settings UI.
suite("portaterm.gpuAcceleration in a real editor", () => {
  test("is registered with 'auto' as its default", async () => {
    const extension = vscode.extensions.all.find((e) => e.packageJSON?.name === "portaterm");
    assert.ok(extension, "the extension under test is not loaded");
    await extension.activate();
    const inspected = vscode.workspace.getConfiguration("portaterm").inspect<string>("gpuAcceleration");
    assert.strictEqual(inspected?.defaultValue, "auto");
  });

  test("round-trips 'off' through the workspace settings", async () => {
    const config = vscode.workspace.getConfiguration("portaterm");
    await config.update("gpuAcceleration", "off", vscode.ConfigurationTarget.Workspace);
    try {
      assert.strictEqual(vscode.workspace.getConfiguration("portaterm").get("gpuAcceleration"), "off");
    } finally {
      await config.update("gpuAcceleration", undefined, vscode.ConfigurationTarget.Workspace);
    }
  });
});

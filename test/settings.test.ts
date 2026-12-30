import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { initTheme, type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import btw from "../extensions/btw/index.ts";

test("/btw-settings saves and resets model choices with the native picker", async () => {
	initTheme("dark", false);
	const commands = new Map();
	btw({ on() {}, registerCommand: (name, command) => commands.set(name, command) } as unknown as ExtensionAPI);
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "btw-settings-test-"));
	const file = path.join(dir, ".pi", "btw", "settings.json");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, JSON.stringify({ knowledgeModel: "default", investigationModel: "fixture/model-299", unrelated: "keep" }));
	const models = Array.from({ length: 300 }, (_, n) => ({ provider: "fixture", id: `model-${n}`, name: `Test Model ${n}` }));
	let refreshSignal: AbortSignal | undefined;
	let holdRefresh = false;
	let refreshFinished: Promise<void>;
	let component: any;
	const ctx = {
		mode: "tui", cwd: dir, model: models[0],
		modelRegistry: {
			getAvailable: () => models, getAll: () => models,
			find: (provider, id) => models.find(m => m.provider === provider && m.id === id),
			getError: () => undefined,
			refresh: ({ signal }) => {
				refreshSignal = signal;
				refreshFinished = Promise.resolve();
				if (holdRefresh) return new Promise(resolve => signal.addEventListener("abort", () => resolve({ errors: new Map(), aborted: true }), { once: true }));
				return Promise.resolve({ errors: new Map(), aborted: false });
			},
		},
		ui: {
			notify() {},
			custom: async factory => {
				let closed = false;
				component = factory({ requestRender() {} }, { fg: (_color, text) => text }, {}, () => { closed = true; });
				component.focused = true;
				const key = (data: string) => component.handleInput(data);
				const text = (width = 120) => component.render(width).map(stripTerminalSequences).join("\n");
				const saved = () => JSON.parse(fs.readFileSync(file, "utf8"));
				const openKnowledge = () => { key("\x1b[B"); key("\r"); for (let n = 0; n < 5; n++) key("\x1b[B"); key("\r"); };
				openKnowledge();
				assert.match(text(), /Only showing models/); // Actual /model component, not a replacement list.
				assert.ok(component.render(120).join("").includes(CURSOR_MARKER), "search input has focus");
				key("model-247");
				await refreshFinished!;
				await new Promise(resolve => setTimeout(resolve, 0)); // Let the picker's catalog refresh settle.
				assert.match(text(), /model-247/);
				key("\r");
				assert.equal(saved().knowledgeModel, "fixture/model-247");
				assert.equal(saved().investigationModel, "fixture/model-299");
				assert.equal(saved().unrelated, "keep");
				assert.equal(ctx.model.id, "model-0", "main session model unchanged");

				key("\r"); key("no-such-model-zzzz");
				assert.match(text(), /No matching models/);
				key("\r"); key("\x1b");
				assert.equal(saved().knowledgeModel, "fixture/model-247", "cancel/empty results do not save");
				assert.equal(closed, false, "Esc returns to settings");
				key("\r"); key("\x12");
				assert.equal(saved().knowledgeModel, "default", "Ctrl+R restores inheritance");

				key("\x1b[B"); key("\x1b[B"); key("\r");
				key("model-128"); key("\r");
				assert.equal(saved().investigationModel, "fixture/model-128");
				key("\r"); key("model-129");
				fs.writeFileSync(file, "invalid JSON");
				key("\r");
				assert.match(text(), /fixture\/model-128/, "save failure rolls back displayed selection");
				assert.equal(fs.readFileSync(file, "utf8"), "invalid JSON", "invalid settings are not overwritten");
				for (const line of component.render(40)) assert.ok(visibleWidth(line) <= 40);
				await new Promise(resolve => setTimeout(resolve, 0));
				holdRefresh = true;
				key("\r"); component.dispose();
				await new Promise(resolve => setTimeout(resolve, 0));
				assert.ok(refreshSignal?.aborted, "disposing settings cancels picker refresh");
			},
		},
	};
	try {
		await commands.get("btw-settings").handler("", ctx as unknown as ExtensionCommandContext);
		assert.ok(component, "/btw-settings should open the settings UI");
	} finally {
		component?.dispose();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

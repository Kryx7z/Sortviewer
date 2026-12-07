// SPDX-License-Identifier: AGPL-3.0-or-later
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const SCRIPT = path.join(__dirname, '..', 'js', 'sortviewer.js');

/** Minimal stand-in for the Vue 2 viewer component: `fileList` is a reactive-style accessor. */
function createViewerVm() {
	const data = { fileList: [], currentIndex: 0 };
	const vm = { _data: data, openFileInfo() {} };
	for (const key of Object.keys(data)) {
		Object.defineProperty(vm, key, {
			configurable: true,
			enumerable: true,
			get() { return this._data[key]; },
			set(value) { this._data[key] = value; },
		});
	}
	return vm;
}

const entry = (name, fileid) => ({ basename: name, filename: `/dir/${name}`, fileid, source: `S:${name}`, etag: `e:${name}` });

/**
 * Loads a fresh copy of the script in a fake browser.
 * `filesNodes`: full sorted list held by the Files app (null = not reachable).
 * `domRows`:    rows currently rendered (virtual scrolling => subset).
 */
function loadScript({ filesNodes = null, domRows = [], viewerAttached = true, debug = false } = {}) {
	const viewerVm = createViewerVm();
	const warnings = [];
	const timers = [];

	const rowElements = domRows.map(({ name, fileid }) => ({
		__vue__: filesNodes ? { $parent: { nodes: filesNodes } } : undefined,
		parentElement: null,
		getAttribute: (attr) => ({
			'data-cy-files-list-row-name': name,
			'data-cy-files-list-row-fileid': fileid === undefined ? null : String(fileid),
		}[attr] ?? null),
	}));

	const openCalls = [];
	const fakeWindow = {
		OCA: {
			Viewer: {
				__ob__: { dep: { subs: viewerAttached ? [{ vm: {} }, { vm: viewerVm }] : [] } },
				open(...args) {
					openCalls.push(args);
					return 'native-result';
				},
			},
		},
		setTimeout: (fn) => { timers.push(fn); return timers.length; },
		localStorage: { getItem: () => (debug ? '1' : null) },
	};

	global.window = fakeWindow;
	Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'test' }, configurable: true, writable: true });
	global.NodeFilter = { SHOW_ELEMENT: 1, SHOW_COMMENT: 128 };
	global.document = {
		body: {},
		querySelector: () => rowElements[0] ?? null,
		querySelectorAll: () => rowElements,
		createTreeWalker: () => ({ nextNode: () => null }),
	};
	const realWarn = console.warn;
	console.warn = (...args) => warnings.push(args.join(' '));

	delete require.cache[require.resolve(SCRIPT)];
	require(SCRIPT);
	console.warn = realWarn;

	return { vm: viewerVm, window: fakeWindow, warnings, openCalls, timers };
}

const names = (list) => list.map((f) => f.basename);

test('big folder: uses the full Files list even when few rows are rendered', () => {
	const filesNodes = [
		{ basename: 'folder', fileid: 1 },
		{ basename: 'z.jpg', fileid: 26 },
		{ basename: 'm.jpg', fileid: 13 },
		{ basename: 'a.jpg', fileid: 1001 },
		{ basename: 'q.jpg', fileid: 17 },
	];
	const { vm } = loadScript({ filesNodes, domRows: [{ name: 'z.jpg', fileid: 26 }] });

	const native = [entry('a.jpg', 1001), entry('m.jpg', 13), entry('q.jpg', 17), entry('z.jpg', 26)];
	vm.fileList = native;

	assert.deepEqual(names(vm.fileList), ['z.jpg', 'm.jpg', 'a.jpg', 'q.jpg']);
});

test('keeps the very same file objects (no copies, no mutation)', () => {
	const filesNodes = [{ basename: 'b.png', fileid: 2 }, { basename: 'a.jpg', fileid: 1 }];
	const { vm } = loadScript({ filesNodes, domRows: [{ name: 'b.png', fileid: 2 }] });

	const a = entry('a.jpg', 1);
	const b = entry('b.png', 2);
	const snapshot = JSON.stringify([a, b]);
	vm.fileList = [a, b];

	assert.equal(vm.fileList[0], b);
	assert.equal(vm.fileList[1], a);
	assert.equal(JSON.stringify([a, b]), snapshot);
});

test('first open before any timer fires: the open() hook patches the viewer in time', () => {
	const filesNodes = [{ basename: 'b.png', fileid: 2 }, { basename: 'a.jpg', fileid: 1 }];
	// The viewer instance is not discoverable when the script loads...
	const { vm, window } = loadScript({ filesNodes, domRows: [{ name: 'b.png', fileid: 2 }], viewerAttached: false });
	// ...but is by the time the user opens a file.
	window.OCA.Viewer.__ob__.dep.subs.push({ vm });

	window.OCA.Viewer.open();
	vm.fileList = [entry('a.jpg', 1), entry('b.png', 2)];

	assert.deepEqual(names(vm.fileList), ['b.png', 'a.jpg']);
});

test('open() hook is a pure pass-through', () => {
	const { window, openCalls } = loadScript({ viewerAttached: false });
	const args = [{ path: '/dir/a.jpg', list: [1, 2] }];

	const result = window.OCA.Viewer.open(...args);

	assert.equal(result, 'native-result');
	assert.deepEqual(openCalls, [args]);
});

test('falls back to the rendered rows only when they cover every file', () => {
	const rows = [
		{ name: 'c.webp', fileid: 3 },
		{ name: 'a.jpg', fileid: 1 },
		{ name: 'b.png', fileid: 2 },
	];
	const { vm } = loadScript({ filesNodes: null, domRows: rows });

	vm.fileList = [entry('a.jpg', 1), entry('b.png', 2), entry('c.webp', 3)];

	assert.deepEqual(names(vm.fileList), ['c.webp', 'a.jpg', 'b.png']);
});

test('keeps the native order and warns once when nothing covers the list', () => {
	const { vm, warnings } = loadScript({ filesNodes: null, domRows: [{ name: 'a.jpg', fileid: 1 }] });
	const originalWarn = console.warn;
	console.warn = (...args) => warnings.push(args.join(' '));

	vm.fileList = [entry('a.jpg', 1), entry('b.png', 2), entry('c.webp', 3)];
	vm.fileList = [entry('a.jpg', 1), entry('b.png', 2), entry('c.webp', 3)];
	console.warn = originalWarn;

	assert.deepEqual(names(vm.fileList), ['a.jpg', 'b.png', 'c.webp']);
	assert.equal(warnings.filter((w) => w.includes('__sortviewerDiag')).length, 1);
});

test('matches by file id: names differing only by case or containing % are safe', () => {
	const filesNodes = [
		{ basename: 'a.jpg', fileid: 20 },
		{ basename: 'A.jpg', fileid: 10 },
		{ basename: '%41.jpg', fileid: 30 },
	];
	const { vm } = loadScript({ filesNodes, domRows: [{ name: 'a.jpg', fileid: 20 }] });

	vm.fileList = [entry('A.jpg', 10), entry('%41.jpg', 30), entry('a.jpg', 20)];

	assert.deepEqual(names(vm.fileList), ['a.jpg', 'A.jpg', '%41.jpg']);
});

test('falls back to the exact name when file ids are missing', () => {
	const filesNodes = [{ basename: 'b.png' }, { basename: 'a.jpg' }];
	const { vm } = loadScript({ filesNodes, domRows: [{ name: 'b.png' }] });

	vm.fileList = [{ basename: 'a.jpg' }, { basename: 'b.png' }];

	assert.deepEqual(names(vm.fileList), ['b.png', 'a.jpg']);
});

test('lists with fewer than two files are left alone', () => {
	const { vm } = loadScript({ filesNodes: [{ basename: 'a.jpg', fileid: 1 }], domRows: [{ name: 'a.jpg', fileid: 1 }] });
	const single = [entry('a.jpg', 1)];

	vm.fileList = single;

	assert.equal(vm.fileList, single);
});

test('__sortviewerDiag reports what it can see', () => {
	const filesNodes = [{ basename: 'b.png', fileid: 2 }, { basename: 'a.jpg', fileid: 1 }];
	const { window } = loadScript({ filesNodes, domRows: [{ name: 'b.png', fileid: 2 }] });
	const log = console.log;
	console.log = () => {};
	const report = window.__sortviewerDiag();
	console.log = log;

	assert.equal(report.viewerFound, true);
	assert.equal(report.viewerPatched, true);
	assert.equal(report.openHooked, true);
	assert.equal(report.filesNodes.key, 'nodes');
	assert.equal(report.filesNodes.length, 2);
});

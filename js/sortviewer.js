/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sort Viewer
 *
 * Makes the Nextcloud media viewer (previous / next) follow the order in which
 * the Files app is currently displaying a folder.
 *
 * How it works
 * ------------
 * The viewer builds its carousel from its own `fileList`. This script finds the
 * viewer component and wraps the setter of `fileList`, so that every list the
 * viewer assigns is re-sorted *before* the viewer derives the previous/next files
 * from it. The original file objects are never copied or modified, and
 * `OCA.Viewer.open()` arguments are never touched.
 *
 * The order is read from the sorted node list the Files app keeps in memory
 * (works with huge folders thanks to virtual scrolling) and, as a fallback, from
 * the rows currently rendered. If neither covers every file of the carousel, the
 * native order is kept, so the viewer can never end up half-sorted.
 *
 * It relies on internals (Vue 2 component instances), not on a public API.
 * If a Nextcloud update moves them, run `__sortviewerDiag()` in the browser
 * console and include the output in a bug report.
 */
(function () {
	'use strict';

	const LOG_PREFIX = '[Sort Viewer]';
	const DEBUG_STORAGE_KEY = 'sortviewerDebug';

	/** Property names under which the Files app exposes its sorted node list, by priority. */
	const FILES_NODE_KEYS = ['nodes', 'dirContentsSorted', 'sortedNodes'];

	/** Polling schedule used while waiting for the viewer to exist. */
	const FAST_POLL_MS = 200;
	const FAST_POLL_ATTEMPTS = 50;
	const SLOW_POLL_MS = 1000;
	const SLOW_POLL_ATTEMPTS = 600;

	// ---------------------------------------------------------------------
	// Logging
	// ---------------------------------------------------------------------

	const warned = new Set();

	function isDebugEnabled() {
		try {
			return window.localStorage.getItem(DEBUG_STORAGE_KEY) === '1';
		} catch (error) {
			return false;
		}
	}

	function debug(...args) {
		if (isDebugEnabled()) {
			console.log(LOG_PREFIX, ...args);
		}
	}

	/** Always-visible warning, emitted once per page load per key. */
	function warnOnce(key, message) {
		if (warned.has(key)) {
			return;
		}
		warned.add(key);
		console.warn(`${LOG_PREFIX} ${message} Run __sortviewerDiag() in this console and include the output in a bug report.`);
	}

	// ---------------------------------------------------------------------
	// File identity
	// ---------------------------------------------------------------------

	const idKey = (fileid) => `id:${fileid}`;
	const nameKey = (name) => `name:${String(name).normalize('NFC')}`;

	function hasValue(value) {
		return value !== undefined && value !== null && value !== '';
	}

	/** Display name of a Files node or of a viewer file entry. */
	function entryName(entry) {
		return entry && (entry.basename || entry.displayname || (entry.attributes && entry.attributes.displayname) || null);
	}

	/**
	 * Builds a lookup from a sequence of {fileid, name} items. Each item is
	 * reachable by its file id and by its exact name; the first occurrence wins.
	 */
	function buildRanking(items) {
		const ranks = new Map();
		let position = 0;
		for (const { fileid, name } of items) {
			const keys = [];
			if (hasValue(fileid)) keys.push(idKey(fileid));
			if (hasValue(name)) keys.push(nameKey(name));
			if (keys.length === 0) continue;
			for (const key of keys) {
				if (!ranks.has(key)) ranks.set(key, position);
			}
			position += 1;
		}
		return { ranks, size: position };
	}

	/** Rank of a viewer file entry in a ranking, or undefined. */
	function rankOf(ranks, entry) {
		if (hasValue(entry.fileid) && ranks.has(idKey(entry.fileid))) {
			return ranks.get(idKey(entry.fileid));
		}
		const name = entryName(entry);
		return hasValue(name) ? ranks.get(nameKey(name)) : undefined;
	}

	// ---------------------------------------------------------------------
	// Order providers
	// ---------------------------------------------------------------------

	/** Walks up from `element`, yielding every Vue 2 instance found on the way. */
	function* vueInstancesAbove(element) {
		const seen = new Set();
		for (let el = element; el && el !== document.body; el = el.parentElement) {
			for (let vm = el.__vue__; vm; vm = vm.$parent) {
				if (!seen.has(vm)) {
					seen.add(vm);
					yield vm;
				}
			}
		}
	}

	function readArray(vm, key) {
		let value;
		try {
			value = vm[key];
		} catch (error) {
			value = undefined;
		}
		if (!Array.isArray(value) && vm.$props) {
			value = vm.$props[key];
		}
		return Array.isArray(value) && value.length > 0 && entryName(value[0]) ? value : null;
	}

	/** Finds the sorted node list of the Files app, starting from a rendered row. */
	function findFilesNodes() {
		const row = document.querySelector('[data-cy-files-list-row]');
		if (!row) {
			return null;
		}
		for (const vm of vueInstancesAbove(row)) {
			for (const key of FILES_NODE_KEYS) {
				const list = readArray(vm, key);
				if (list) {
					return { key, list };
				}
			}
		}
		return null;
	}

	const filesNodesProvider = {
		name: 'files-nodes',
		read() {
			const found = findFilesNodes();
			if (!found) return null;
			const items = found.list.map((node) => ({ fileid: node.fileid, name: entryName(node) }));
			return { ...buildRanking(items), source: `${this.name}:${found.key}` };
		},
	};

	const domRowsProvider = {
		name: 'dom-rows',
		read() {
			const rows = document.querySelectorAll('[data-cy-files-list-row]');
			const items = Array.from(rows, (row) => ({
				fileid: row.getAttribute('data-cy-files-list-row-fileid'),
				name: row.getAttribute('data-cy-files-list-row-name'),
			}));
			return { ...buildRanking(items), source: this.name };
		},
	};

	const PROVIDERS = [filesNodesProvider, domRowsProvider];

	// ---------------------------------------------------------------------
	// Sorting
	// ---------------------------------------------------------------------

	/**
	 * Returns a new array holding the same objects as `list`, in the order shown
	 * by the Files app. Returns `list` itself when no provider can place every entry.
	 */
	function sortLikeFiles(list) {
		if (!Array.isArray(list) || list.length < 2) {
			return list;
		}

		for (const provider of PROVIDERS) {
			let result = null;
			try {
				result = provider.read();
			} catch (error) {
				debug(`provider ${provider.name} failed`, error);
			}
			if (!result) {
				continue;
			}

			const ranked = list.map((entry) => ({ entry, rank: rankOf(result.ranks, entry) }));
			if (ranked.some(({ rank }) => rank === undefined)) {
				debug(`${result.source} cannot place every file (${result.size} known, ${list.length} requested)`);
				continue;
			}

			ranked.sort((a, b) => a.rank - b.rank);
			debug(`sorted ${list.length} files using ${result.source}`);
			return ranked.map(({ entry }) => entry);
		}

		warnOnce('no-order', 'Could not read the order of the Files list; the native viewer order is kept.');
		return list;
	}

	// ---------------------------------------------------------------------
	// Viewer integration
	// ---------------------------------------------------------------------

	function isViewerInstance(vm) {
		return Boolean(vm) && typeof vm.openFileInfo === 'function' && 'fileList' in vm;
	}

	/**
	 * Locates the viewer component. It is detached from the DOM while closed, so
	 * the primary lookup goes through the watchers of the reactive `OCA.Viewer`.
	 */
	function findViewerInstance() {
		try {
			const subscribers = window.OCA?.Viewer?.__ob__?.dep?.subs ?? [];
			for (const subscriber of subscribers) {
				if (isViewerInstance(subscriber?.vm)) {
					return subscriber.vm;
				}
			}
		} catch (error) {
			debug('reactive lookup failed', error);
		}

		try {
			const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT);
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				if (isViewerInstance(node.__vue__)) {
					return node.__vue__;
				}
			}
		} catch (error) {
			debug('DOM lookup failed', error);
		}
		return null;
	}

	const patchedInstances = new WeakSet();

	/** Wraps the `fileList` setter of the viewer so assigned lists are sorted first. */
	function patchViewer(vm) {
		if (patchedInstances.has(vm)) {
			return true;
		}

		const descriptor = Object.getOwnPropertyDescriptor(vm, 'fileList');
		if (!descriptor || !descriptor.get || !descriptor.set || !descriptor.configurable) {
			warnOnce('descriptor', 'The viewer does not expose a patchable file list.');
			return false;
		}

		Object.defineProperty(vm, 'fileList', {
			configurable: true,
			enumerable: descriptor.enumerable,
			get: descriptor.get,
			set(value) {
				let sorted = value;
				try {
					sorted = sortLikeFiles(value);
				} catch (error) {
					debug('sorting failed, using native order', error);
				}
				descriptor.set.call(this, sorted);
			},
		});

		patchedInstances.add(vm);
		debug('viewer patched');
		return true;
	}

	function ensurePatched() {
		try {
			const vm = findViewerInstance();
			return vm ? patchViewer(vm) : false;
		} catch (error) {
			debug('patching failed', error);
			return false;
		}
	}

	let openHooked = false;

	/**
	 * Wraps `OCA.Viewer.open` as a pure pass-through whose only job is to make
	 * sure the viewer is patched before it starts loading the folder.
	 */
	function hookViewerOpen() {
		const viewer = window.OCA?.Viewer;
		if (openHooked || !viewer || typeof viewer.open !== 'function') {
			return;
		}
		const originalOpen = viewer.open;
		viewer.open = function (...args) {
			ensurePatched();
			return originalOpen.apply(this, args);
		};
		openHooked = true;
	}

	// ---------------------------------------------------------------------
	// Diagnostics
	// ---------------------------------------------------------------------

	function describeInstance(vm) {
		const arrays = {};
		const keys = [
			...Object.keys(vm.$props || {}),
			...Object.keys(vm._data || {}),
			...Object.keys(vm._setupState || {}),
		];
		for (const key of keys) {
			try {
				if (Array.isArray(vm[key])) arrays[key] = vm[key].length;
			} catch (error) {
				// Ignore getters that throw.
			}
		}
		return { name: vm.$options?.name ?? vm.$options?._componentTag ?? null, arrays };
	}

	/** Prints and returns what the script can see. Meant for bug reports. */
	window.__sortviewerDiag = function () {
		const row = document.querySelector('[data-cy-files-list-row]');
		const viewer = findViewerInstance();
		const filesNodes = findFilesNodes();
		const report = {
			nextcloud: window.OC?.config?.versionstring ?? null,
			userAgent: navigator.userAgent,
			viewerFound: Boolean(viewer),
			viewerPatched: Boolean(viewer) && patchedInstances.has(viewer),
			openHooked,
			renderedRows: document.querySelectorAll('[data-cy-files-list-row]').length,
			filesNodes: filesNodes
				? { key: filesNodes.key, length: filesNodes.list.length, first: filesNodes.list.slice(0, 3).map(entryName) }
				: null,
			componentChain: row ? Array.from(vueInstancesAbove(row), describeInstance) : [],
		};
		console.log(JSON.stringify(report, null, 2));
		return report;
	};

	// ---------------------------------------------------------------------
	// Bootstrap
	// ---------------------------------------------------------------------

	let attempts = 0;

	function bootstrap() {
		hookViewerOpen();
		const patched = ensurePatched();
		attempts += 1;

		if (patched && openHooked) {
			return;
		}
		if (attempts < FAST_POLL_ATTEMPTS) {
			window.setTimeout(bootstrap, FAST_POLL_MS);
		} else if (attempts < FAST_POLL_ATTEMPTS + SLOW_POLL_ATTEMPTS) {
			window.setTimeout(bootstrap, SLOW_POLL_MS);
		} else {
			warnOnce('viewer-not-found', 'The Nextcloud viewer was not found.');
		}
	}

	bootstrap();
}());

// The public build ("own files"): it holds none of the original game. The player points the page at their
// own copy of Dragons of Flame (the DOS folder with GAME.EXE, or its zip); this script checks it, takes the
// 42 picture/sound files and reads the maps, texts and tables out of GAME.EXE (the same as
// tools/install_data.py), keeps the result in this browser's IndexedDB so it is not asked again, and writes
// it into the game's file system (/game/*.dat, /data/*.json) before the game starts. Nothing is uploaded.
// Only the public build's page loads this file (web/build.sh); the private build's packs carry the files instead.
(function () {
  // The .dat files the engine reads.
  const NEED = ['caramon', 'child', 'clips', 'flint', 'gilth', 'goldmoon', 'laurana', 'missle', 'mpl0', 'mpl1', 'mpl2', 'msva', 'msvb',
    'msvc', 'msvf', 'msvh', 'msvi', 'msvj', 'msvk', 'msvl', 'msvm', 'msvn', 'msvo', 'msvp', 'msvq', 'msvr', 'nomad', 'objpic', 'pannel',
    'pax', 'qtiles', 'raistlin', 'river', 'sbits', 'stokens', 'sturm', 'tanis', 'tassle', 'title', 'utiles', 'utokens', 'wtiles'].map(n => n + '.dat');
  const DB = 'dof-own', STORE = 'files', KEY = 'game';

  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function idbDo(mode, f) {
    const db = await idb();
    return new Promise((res, rej) => {
      const t = db.transaction(STORE, mode), q = f(t.objectStore(STORE));
      t.oncomplete = () => { db.close(); res(q && q.result); };
      t.onerror = t.onabort = () => { db.close(); rej(t.error); };
    });
  }
  const load = () => idbDo('readonly', s => s.get(KEY)).catch(() => null);
  const save = v => idbDo('readwrite', s => s.put(v, KEY));
  const forget = () => idbDo('readwrite', s => s.delete(KEY));

  // ---- reading a zip (stored or deflated entries), with the browser's own decompressor
  async function unzip(buf) {
    const b = new Uint8Array(buf), v = new DataView(buf), out = [];
    let e = b.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('that zip file looks damaged');
    let p = v.getUint32(e + 16, true);
    const n = v.getUint16(e + 10, true);
    for (let i = 0; i < n && v.getUint32(p, true) === 0x02014b50; i++) {
      const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true), nlen = v.getUint16(p + 28, true);
      const xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), loc = v.getUint32(p + 42, true);
      const name = new TextDecoder('latin1').decode(b.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (name.endsWith('/')) continue;
      const start = loc + 30 + v.getUint16(loc + 26, true) + v.getUint16(loc + 28, true);
      const raw = b.subarray(start, start + csize);
      let data;
      if (method === 0) data = raw;
      else if (method === 8 && typeof DecompressionStream !== 'undefined')
        data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      else continue;
      out.push({ name, data });
    }
    return out;
  }

  // ---- GAME.EXE: its data segment starts at EXE image offset 0x8c20 (docs/formats.md); as tools/install_data.py
  function extract(exe) {
    const v = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
    if (exe.length < 0x10000 / 2 || exe[0] !== 0x4d || exe[1] !== 0x5a) throw new Error('GAME.EXE is not a DOS program');
    const B = v.getUint16(8, true) * 16 + 0x8c20;
    const u16 = off => v.getUint16(B + off, true);
    const bytes = (off, n) => { if (B + off + n > exe.length) throw new Error('short'); return Array.from(exe.subarray(B + off, B + off + n)); };
    const words = (off, n) => Array.from({ length: n }, (_, i) => u16(off + 2 * i));
    const rows = (a, w) => Array.from({ length: Math.floor(a.length / w) }, (_, r) => a.slice(r * w, r * w + w));
    const out = {};
    const w = u16(0x5b60), h = u16(0x5b62);
    out['world_map.json'] = { width: w, height: h, comment: 'block numbers into stokens.dat; row-major; written by install.py from game.exe', blocks: rows(bytes(0x5b64, w * h), w) };
    out['tile_attributes.json'] = { comment: 'one byte per wtiles tile: 0 open, 1 blocks movement, 0x80 special', tiles: bytes(0x1b3e, 0x1c76 - 0x1b3e) };
    const msgs = words(0x1792, 120).map(p => {
      let e = B + p; while (e < exe.length && exe[e]) e++;
      return Array.from(exe.subarray(B + p, e), c => String.fromCharCode(c)).join('');
    });
    out['messages.json'] = { comment: 'Message-box texts from game.exe (pointer table at data 0x1792).', messages: msgs };
    const t = words(0x658c, 21), levels = {};
    for (let i = 0; i < 6; i++) {
      const [off, lw, lh] = t.slice(3 + i * 3, 6 + i * 3);
      levels[String(i + 2)] = { width: lw, height: lh, data_offset: '0x' + off.toString(16), cells: rows(bytes(off, lw * lh), lw) };
    }
    out['levels_2_to_7.json'] = { comment: 'Interior level maps from game.exe (level table at data 0x658c). Cells are utiles tile numbers.', levels };
    out['quest_map.json'] = { comment: 'Quest map from game.exe: terrain (0x57A0), armies (0x3F28), factor (0x1C9A).',
      terrain: rows(words(0x57A0, 480), 20), armies: rows(bytes(0x3F28, 480), 20), factor: bytes(0x1C9A, 128) };
    out['strip_tables.json'] = { comment: 'Outdoor combat-strip tables from game.exe (0x225e north-south, 0x1eba east-west).',
      north_south: rows(bytes(0x225e, 912), 3), east_west: rows(bytes(0x1eba, 912), 3) };
    out['interior_tables.json'] = { comment: 'Interior side-view tables from game.exe (0x1dee, 0x1e54, 0x2668, 0x2602).',
      cell_to_block_ew: bytes(0x1dee, 102), cell_to_block_ns: bytes(0x1e54, 102), exits: bytes(0x2668, 128), secret_flags: bytes(0x2602, 102) };
    // The version check: this is the layout of the DOS release the engine knows (a 20x24-block world, the six levels
    // inside the data, messages that read as text). Another release would fail here instead of starting with nonsense.
    const lv = Object.values(levels);
    if (w !== 20 || h !== 24 || lv.some(l => !l.width || !l.height || l.width * l.height > 4096) || !/Pax Tharkas|Sla-Mori|Laurana/i.test(msgs.join(' ')))
      throw new Error('version');
    return out;
  }

  // From the files the player picked: { dats: {name: bytes}, data: {json name: object} }, or an error in plain words.
  async function build(list) {
    let files = [];
    for (const f of list) {
      const name = (f.webkitRelativePath || f.name).split('/').pop();
      if (/\.zip$/i.test(name)) {
        try { files = files.concat((await unzip(await f.arrayBuffer())).map(z => ({ name: z.name.split('/').pop(), data: z.data }))); }
        catch (e) { throw new Error(name + ': ' + e.message + '.'); }
      } else if (/\.(dat|exe)$/i.test(name) && f.size < 4 << 20) files.push({ name, data: new Uint8Array(await f.arrayBuffer()) });
    }
    const by = {};
    for (const f of files) by[f.name.toLowerCase()] = f.data;
    if (!by['game.exe']) throw new Error('GAME.EXE is not there: pick the folder of your Dragons of Flame copy that holds GAME.EXE (or the zip it came in).');
    const missing = NEED.filter(n => !by[n]);
    if (missing.length) throw new Error('Some of the game\'s files are missing: ' + missing.map(n => n.toUpperCase()).join(', ') +
      '. Pick the whole folder that holds GAME.EXE (a complete DOS copy has ' + NEED.length + ' .DAT files).');
    let data;
    try { data = extract(by['game.exe']); }
    catch (e) { throw new Error('This GAME.EXE is not the DOS release of Dragons of Flame (1989) that this engine reads. Pick the DOS version\'s folder.'); }
    const dats = {};
    for (const n of NEED) dats[n] = by[n];
    return { dats, data, made: new Date().toISOString() };
  }

  function install(FS, set) {
    FS.mkdirTree('/game'); FS.mkdirTree('/data');
    for (const [n, d] of Object.entries(set.dats)) FS.writeFile('/game/' + n, d);
    for (const [n, o] of Object.entries(set.data)) FS.writeFile('/data/' + n, JSON.stringify(o));
  }

  // Called from the page's preRun: resolves once the files are in the game's file system. `ask()` shows the
  // picker and returns a promise of the chosen FileList; `told(text)` shows an error.
  async function provide(FS, ask, told) {
    let set = await load();
    while (!set) {
      const list = await ask();
      try {
        set = await build(Array.from(list || []));
        try { await save(set); } catch (e) { console.warn('could not keep the game files in this browser', e); }
        try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { }
      } catch (e) { told(e.message); }
    }
    install(FS, set);
  }

  window.DofOwn = { provide, forget, build, extract, unzip, NEED };
})();

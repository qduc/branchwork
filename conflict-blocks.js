(() => {
  function markerKind(line, markerSize) {
    const marker = /^(<+|\|+|=+|>+)(?: ([\s\S]*))?(?![\s\S])/.exec(line);
    if (!marker) return null;
    const [, run, label] = marker;
    if (run[0] === '=' && label !== undefined) return null;
    if (run.length === markerSize) return run[0];
    // A marker-shaped line at another conventional width could be a stale
    // or nested conflict left by a different merge driver or attribute.
    return run.length >= 7 ? 'ambiguous' : null;
  }

  function parse(text, markerSize = 7) {
    if (!Number.isSafeInteger(markerSize) || markerSize < 1) return null;

    const blocks = [];
    let phase = 'outside';
    let start, sideStart, ours, base;
    for (let offset = 0; offset < text.length;) {
      const newline = text.indexOf('\n', offset);
      const next = newline === -1 ? text.length : newline + 1;
      let lineEnd = newline === -1 ? text.length : newline;
      if (lineEnd > offset && text[lineEnd - 1] === '\r') lineEnd--;
      const marker = markerKind(text.slice(offset, lineEnd), markerSize);

      if (marker === '<' && phase === 'outside') {
        start = offset;
        sideStart = next;
        base = null;
        phase = 'ours';
      } else if (marker === '|' && phase === 'ours') {
        ours = text.slice(sideStart, offset);
        sideStart = next;
        phase = 'base';
      } else if (marker === '=' && (phase === 'ours' || phase === 'base')) {
        if (phase === 'ours') ours = text.slice(sideStart, offset);
        else base = text.slice(sideStart, offset);
        sideStart = next;
        phase = 'theirs';
      } else if (marker === '>' && phase === 'theirs') {
        blocks.push({start, end: next, ours, base, theirs: text.slice(sideStart, offset)});
        phase = 'outside';
      } else if (marker !== null) {
        return null;
      }

      offset = next;
    }

    return phase === 'outside' ? blocks : null;
  }

  function applyTextEdit(draft, edited) {
    if (!draft.includes('\r')) return edited;
    const previous = draft.replace(/\r\n?/g,'\n');
    let start = 0;
    while (start < previous.length && start < edited.length && previous[start] === edited[start]) {
      start++;
    }
    let beforeEnd = previous.length, afterEnd = edited.length;
    while (beforeEnd > start && afterEnd > start && previous[beforeEnd-1] === edited[afterEnd-1]) {
      beforeEnd--;
      afterEnd--;
    }
    const rawOffset = offset => {
      for (const breakAt of draft.matchAll(/\r\n/g)) {
        if (breakAt.index >= offset) break;
        offset++;
      }
      return offset;
    };
    const rawStart = rawOffset(start), rawEnd = rawOffset(beforeEnd);
    const prefix = draft.slice(0,rawStart), suffix = draft.slice(rawEnd);
    const lineEndings = draft.slice(rawStart,rawEnd).match(/\r\n|[\r\n]/g) || [];
    const fallback = suffix.match(/\r\n|[\r\n]/)?.[0] ||
      prefix.match(/\r\n|[\r\n]/g)?.at(-1) || '\n';
    let newline = 0;
    const replacement = edited.slice(start,afterEnd).replace(/\n/g,()=>lineEndings[newline++] || fallback);
    return prefix+replacement+suffix;
  }

  window.branchworkConflictBlocks = {parse,applyTextEdit};
})();

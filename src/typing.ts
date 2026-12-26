import {
  currentDocument,
  documentPreferences,
  saveDocumentPreferences,
  getDocument,
  listDocuments,
  saveDocument,
  selectDocument,
  sizes,
  styles,
} from "./documents.js";
import type { Run, TypedPage, TypingData } from "./documents.js";
import { createRecall, onPageLeave, railButton } from "./ui.js";

type SelectionOffsets = { start: number; end: number };

function emptyDocument(): TypingData {
  return { version: 1, runs: [], cursor: 0, size: 25, style: "plain" };
}

function validDocument(data: TypingData) {
  return (
    data.version === 1 &&
    Array.isArray(data.runs) &&
    sizes.includes(data.size) &&
    styles.includes(data.style) &&
    Number.isInteger(data.cursor) &&
    data.cursor >= 0 &&
    data.runs.every(
      (run) =>
        run &&
        typeof run.text === "string" &&
        sizes.includes(run.size) &&
        styles.includes(run.style),
    )
  );
}

function textOf(data: TypingData) {
  return data.runs.map((run) => run.text).join("");
}

function previewOf(data: TypingData) {
  return textOf(data).replace(/\s+/g, " ").trim().slice(0, 150);
}

function sliceRuns(runs: Run[], start: number, end: number): Run[] {
  const result: Run[] = [];
  let offset = 0;
  for (const run of runs) {
    const text = run.text.slice(
      Math.max(0, start - offset),
      Math.max(0, end - offset),
    );
    if (text) result.push({ ...run, text });
    offset += run.text.length;
    if (offset >= end) break;
  }
  return result;
}

function mergeRuns(runs: Run[]) {
  const merged: Run[] = [];
  for (const run of runs) {
    const last = merged.at(-1);
    if (last?.size === run.size && last.style === run.style)
      last.text += run.text;
    else if (run.text) merged.push({ ...run });
  }
  return merged;
}

function changedRange(
  before: string,
  after: string,
  preferred?: SelectionOffsets,
) {
  if (preferred) {
    const prefix = before.slice(0, preferred.start),
      suffix = before.slice(preferred.end);
    if (
      after.length >= prefix.length + suffix.length &&
      after.startsWith(prefix) &&
      after.endsWith(suffix)
    ) {
      return {
        ...preferred,
        text: after.slice(prefix.length, after.length - suffix.length),
      };
    }
  }
  let start = 0;
  while (
    start < Math.min(before.length, after.length) &&
    before[start] === after[start]
  )
    start++;
  let end = before.length,
    afterEnd = after.length;
  while (
    end > start &&
    afterEnd > start &&
    before[end - 1] === after[afterEnd - 1]
  ) {
    end--;
    afterEnd--;
  }
  return { start, end, text: after.slice(start, afterEnd) };
}

export function openTyping(root: HTMLElement): () => Promise<void> {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const app = document.createElement("section");
  app.className = "typing-app";
  app.innerHTML = `
    <section class="typing-tools" aria-label="Typing controls">
      <button type="button" class="typing-caps" aria-label="Caps Lock" aria-pressed="false">ABCDEF</button>
      <div class="typing-sizes" aria-label="Text size"></div>
      <div class="typing-styles" aria-label="Text style"></div>
      <button type="button" class="typing-recall" aria-label="Recall">
        <span class="typing-recall-preview" aria-hidden="true"></span>
      </button>
      <button type="button" class="typing-new">New</button>
      <div class="typing-actions">
        <button type="button" class="typing-undo">Undo</button>
        <button type="button" class="typing-redo">Redo</button>
      </div>
    </section>
    <div class="typing-paper" contenteditable="false" role="textbox" aria-label="Page"
      aria-multiline="true" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"></div>
  `;
  root.append(app);
  const tools = app.querySelector<HTMLElement>(".typing-tools")!;
  const paper = app.querySelector<HTMLElement>(".typing-paper")!;
  const undoButton = app.querySelector<HTMLButtonElement>(".typing-undo")!;
  const redoButton = app.querySelector<HTMLButtonElement>(".typing-redo")!;
  const thumbnail = app.querySelector<HTMLElement>(".typing-recall-preview")!;
  const capsButton = app.querySelector<HTMLButtonElement>(".typing-caps")!;
  let capsOn = false;
  capsButton.onclick = () => {
    capsOn = !capsOn;
    capsButton.setAttribute("aria-pressed", String(capsOn));
    capsButton.textContent = capsOn ? "abcdef" : "ABCDEF";
  };
  let previousPreview = "";
  const sizesRow = app.querySelector<HTMLElement>(".typing-sizes")!;
  const stylesRow = app.querySelector<HTMLElement>(".typing-styles")!;
  const recall = createRecall(app, "Recall pages", signal, () => {
    ++recallGeneration;
    updateControls();
    focusEditor();
  });
  const { rail, shade } = recall;
  rail.classList.add("typing-history");

  let page: TypedPage = { id: crypto.randomUUID() };
  let data = emptyDocument();
  let saved = data;
  let ready = false;
  let closing = false;
  let busy: Promise<void> | undefined;
  let saving: Promise<void> | undefined;
  let timer = 0;
  let recallGeneration = 0;
  const undo: TypingData[] = [];
  const redo: TypingData[] = [];
  let composing = false;
  let nativeEdit: SelectionOffsets | undefined;
  let compositionRange: SelectionOffsets | undefined;

  function updateControls() {
    paper.contentEditable = String(!busy && shade.hidden);
    for (const button of tools.querySelectorAll("button"))
      button.disabled = !ready || !!busy;
    undoButton.disabled ||= !undo.length;
    redoButton.disabled ||= !redo.length;
    thumbnail.textContent = previewOf(data) || previousPreview;
    for (const button of sizesRow.querySelectorAll("button")) {
      button.setAttribute(
        "aria-pressed",
        String(Number(button.value) === data.size),
      );
    }
    for (const button of stylesRow.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.value === data.style));
    }
  }

  function offset(node: Node, index: number) {
    const range = document.createRange();
    range.selectNodeContents(paper);
    range.setEnd(node, index);
    return range.toString().length;
  }

  function selectionOffsets(): SelectionOffsets | undefined {
    const selection = getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (
      !paper.contains(range.startContainer) ||
      !paper.contains(range.endContainer)
    )
      return;
    return {
      start: offset(range.startContainer, range.startOffset),
      end: offset(range.endContainer, range.endOffset),
    };
  }

  function focusCaret(start = data.cursor, end = start) {
    const selection = getSelection();
    if (!selection) return;
    function pointAt(target: number): [Node, number] {
      for (const span of paper.children) {
        const node = span.firstChild;
        if (node instanceof Text) {
          if (target <= node.length) return [node, target];
          target -= node.length;
        }
      }
      return [paper, Math.max(0, paper.childNodes.length - 1)];
    }
    const range = document.createRange();
    range.setStart(...pointAt(start));
    range.setEnd(...pointAt(end));
    selection.removeAllRanges();
    selection.addRange(range);
    const caret = range.getBoundingClientRect(),
      view = paper.getBoundingClientRect();
    if (caret.bottom > view.bottom - 12)
      paper.scrollTop += caret.bottom - view.bottom + 12;
    else if (caret.height && caret.top < view.top + 12)
      paper.scrollTop += caret.top - view.top - 12;
  }

  function render(restoreCaret: boolean) {
    const content = data.runs.map((run) => {
      const span = document.createElement("span");
      span.className = "typing-" + run.style;
      span.style.fontSize = run.size + "px";
      span.textContent = run.text;
      return span;
    });
    paper.replaceChildren(...content);
    if (!content.length || data.runs.at(-1)?.text.endsWith("\n")) {
      const line = document.createElement("br");
      line.dataset.trailing = "";
      paper.append(line);
    }
    updateControls();
    if (restoreCaret) focusCaret();
  }

  async function flush() {
    clearTimeout(timer);
    if (saving) await saving;
    while (data.runs !== saved.runs) {
      if (saving) {
        await saving;
        continue;
      }
      const snapshot = data;
      saving = saveDocument(
        page.id,
        page.revision,
        snapshot,
        previewOf(snapshot),
      )
        .then((result) => {
          page = result;
          saved = snapshot;
          saveDocumentPreferences(page.id, data);
        })
        .finally(() => {
          saving = undefined;
        });
      await saving;
    }
  }

  function scheduleSave() {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      void flush().catch(reportFailure);
    }, 900);
  }

  function reportFailure(error: unknown) {
    console.error("Typing could not save or open a page", error);
  }

  function rememberCursor() {
    if (!ready || busy || composing || !shade.hidden) return;
    const selection = selectionOffsets();
    if (selection && selection.end !== data.cursor) {
      data = { ...data, cursor: selection.end };
      saveDocumentPreferences(page.id, data);
    }
  }

  function replace(start: number, end: number, text: string) {
    if (start === end && !text) return;
    const before = textOf(data);
    const after = before.slice(0, start) + text + before.slice(end);
    // Keep existing oversized pages intact while bounding new growth.
    if (
      (after.length > 20_000 &&
        [...after].length > Math.max(20_000, [...before].length)) ||
      (text.includes("\n") &&
        after.split("\n").length > Math.max(2_000, before.split("\n").length))
    ) {
      render(true);
      return;
    }
    redo.length = 0;
    undo.push({ ...data, cursor: end });
    if (undo.length > 20) undo.shift();
    const runs = mergeRuns([
      ...sliceRuns(data.runs, 0, start),
      { text, size: data.size, style: data.style },
      ...sliceRuns(data.runs, end, Infinity),
    ]);
    data = { ...data, runs, cursor: start + text.length };
    render(true);
    scheduleSave();
  }

  function stepEdit(back: boolean) {
    const previous = (back ? undo : redo).pop();
    if (!previous) return;
    (back ? redo : undo).push(data);
    data = previous;
    render(document.activeElement === paper);
    scheduleSave();
  }

  function changeFont(
    patch: Pick<TypingData, "size"> | Pick<TypingData, "style">,
  ) {
    rememberCursor();
    data = { ...data, ...patch };
    updateControls();
    saveDocumentPreferences(page.id, data);
  }

  function capitalizeInput(type: string) {
    return capsOn && (type === "insertText" || type === "insertReplacementText" || type === "insertFromComposition");
  }

  function readNativeEdit(range?: SelectionOffsets, capitalize = false) {
    const before = textOf(data);
    let after = paper.textContent ?? "";
    if (paper.querySelector("div,p,br:not([data-trailing])")) {
      const trailing = paper.querySelector("[data-trailing]");
      const parent = trailing?.parentNode;
      const sibling = trailing?.nextSibling ?? null;
      trailing?.remove();
      after = paper.innerText;
      if (trailing) parent?.insertBefore(trailing, sibling);
    }
    if (before === after) return;
    const change = changedRange(before, after, range);
    replace(change.start, change.end, capitalize ? change.text.toUpperCase() : change.text);
  }

  paper.addEventListener("beforeinput", (event) => {
    if (!ready) return;
    if (busy || !shade.hidden) {
      event.preventDefault();
      return;
    }
    if (composing || event.isComposing) return;
    if (event.inputType.startsWith("format")) {
      event.preventDefault();
      return;
    }
    const target = event.getTargetRanges?.()[0];
    const range = target
      ? {
          start: offset(target.startContainer, target.startOffset),
          end: offset(target.endContainer, target.endOffset),
        }
      : selectionOffsets();
    nativeEdit = range;
    if (!range || !event.cancelable) return;
    if (
      event.inputType === "historyUndo" ||
      event.inputType === "historyRedo"
    ) {
      event.preventDefault();
      stepEdit(event.inputType === "historyUndo");
      return;
    }
    const newline =
      event.inputType === "insertParagraph" ||
      event.inputType === "insertLineBreak";
    const text = newline
      ? "\n"
      : (event.data ?? event.dataTransfer?.getData("text/plain"));
    if (event.inputType.startsWith("insert") && text !== undefined) {
      event.preventDefault();
      const typed = capitalizeInput(event.inputType) ? text.toUpperCase() : text;
      replace(range.start, range.end, typed.replace(/\r\n?/g, "\n"));
    }
  });

  paper.addEventListener("drop", (event) => {
    event.preventDefault();
  });
  paper.addEventListener("paste", (event) => {
    if (!ready || busy || composing || !shade.hidden || !event.clipboardData)
      return;
    const range = selectionOffsets();
    if (!range) return;
    event.preventDefault();
    replace(
      range.start,
      range.end,
      event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n"),
    );
  });

  paper.addEventListener("compositionstart", () => {
    composing = true;
    compositionRange = selectionOffsets();
  });
  paper.addEventListener("compositionend", () => {
    composing = false;
    readNativeEdit(compositionRange, capsOn);
    compositionRange = undefined;
  });
  paper.addEventListener("input", (event) => {
    if (!ready || busy || composing || (event as InputEvent).isComposing)
      return;
    readNativeEdit(nativeEdit, capitalizeInput((event as InputEvent).inputType));
    nativeEdit = undefined;
  });
  paper.addEventListener("keydown", (event) => {
    if (
      !event.isComposing &&
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "z"
    ) {
      event.preventDefault();
      stepEdit(!event.shiftKey);
    }
  });

  function activate(nextPage: TypedPage, nextData: TypingData) {
    if (!validDocument(nextData)) throw new Error("Unreadable typing page");
    page = nextPage;
    const preferences = documentPreferences(page.id);
    const cursor = Math.min(preferences.cursor ?? nextData.cursor, textOf(nextData).length);
    data = saved = {
      ...nextData,
      cursor,
      size: preferences.size ?? nextData.size,
      style: preferences.style ?? nextData.style,
    };
    undo.length = redo.length = 0;
    paper.scrollTop = 0;
    render(false);
  }

  function runTransition(operation: () => Promise<void>) {
    if (busy) return busy;
    if (composing) {
      composing = false;
      readNativeEdit(compositionRange, capsOn);
      compositionRange = undefined;
    }
    rememberCursor();
    paper.blur();
    busy = Promise.resolve()
      .then(operation)
      .finally(() => {
        busy = undefined;
        updateControls();
        focusEditor();
      });
    updateControls();
    return busy;
  }

  async function showRecall() {
    if (!ready || busy) return;
    if (!shade.hidden) {
      recall.close();
      return;
    }
    const generation = ++recallGeneration;
    rememberCursor();
    paper.blur();
    rail.replaceChildren(railButton(previewOf(data) || "(empty)", recall.close));
    recall.open();
    updateControls();
    const documents = await listDocuments();
    if (generation !== recallGeneration || shade.hidden) return;
    for (const item of documents) {
      if (item.id === page.id) continue;
      rail.append(
        railButton(item.preview || "(empty)", () => {
          void runTransition(async () => {
            await flush();
            const document = await getDocument(item.id);
            if (!document || !validDocument(document.data)) return;
            await selectDocument(item.id);
            previousPreview = previewOf(data) || previousPreview;
            activate(document, document.data);
            recall.close();
          }).catch(reportFailure);
        }),
      );
    }
  }

  app.querySelector<HTMLButtonElement>(".typing-new")!.onclick = () => {
    void runTransition(async () => {
      await flush();
      const blank = emptyDocument();
      const created = { id: crypto.randomUUID() };
      await selectDocument(created.id);
      previousPreview = previewOf(data) || previousPreview;
      activate(created, blank);
      recall.close();
    }).catch(reportFailure);
  };
  undoButton.onclick = () => stepEdit(true);
  redoButton.onclick = () => stepEdit(false);
  app.querySelector<HTMLButtonElement>(".typing-recall")!.onclick = () => {
    void showRecall().catch(reportFailure);
  };

  const labels = ["Small", "Medium", "Large"];
  sizes.forEach((size, index) => {
    const button = railButton(labels[index], () => changeFont({ size }));
    button.textContent = "A";
    button.value = String(size);
    button.style.setProperty("--typing-sample", size * 0.68 + "px");
    sizesRow.append(button);
  });
  for (const style of styles) {
    const button = railButton(style[0].toUpperCase() + style.slice(1), () =>
      changeFont({ style }),
    );
    button.value = style;
    button.classList.add("typing-" + style);
    stylesRow.append(button);
  }
  tools.addEventListener("mousedown", (event) => event.preventDefault());
  tools.addEventListener("click", () => {
    if (document.activeElement !== paper) focusEditor();
  });

  function focusEditor() {
    if (closing || !ready || busy || !shade.hidden) return;
    paper.focus({ preventScroll: true });
    focusCaret();
  }

  function keepKeyboardInEditor(event: KeyboardEvent) {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Tab" || !shade.hidden || busy) {
      event.preventDefault();
      return;
    }
    if (document.activeElement !== paper) focusEditor();
  }

  function resizeForKeyboard() {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const top = Math.max(app.getBoundingClientRect().top, viewport.offsetTop);
    const visible = viewport.offsetTop + viewport.height - top;
    if (
      document.activeElement === paper &&
      viewport.height + 100 < window.innerHeight
    ) {
      app.style.maxHeight = Math.max(0, visible - 12) + "px";
    } else {
      app.style.removeProperty("max-height");
    }
  }

  document.addEventListener("selectionchange", rememberCursor, { signal });
  onPageLeave(signal, () => {
    if (ready && !composing) void flush().catch(reportFailure);
  });
  visualViewport?.addEventListener("resize", resizeForKeyboard, { signal });
  visualViewport?.addEventListener("scroll", resizeForKeyboard, { signal });
  document.addEventListener("keydown", keepKeyboardInEditor, { capture: true, signal });
  // Focus inside the launcher tap so iPadOS can present its native keyboard.
  updateControls();
  paper.focus({ preventScroll: true });

  const initialization = (async () => {
    let found: Awaited<ReturnType<typeof getDocument>>;
    let selectedId: string | undefined;
    try {
      selectedId = await currentDocument();
      found = selectedId ? await getDocument(selectedId) : undefined;
      if (!found || !validDocument(found.data) || !previewOf(found.data)) {
        previousPreview = (await listDocuments()).find(item => item.preview)?.preview || "";
      }
    } catch (error) {
      reportFailure(error);
    }
    // A hardware keyboard can send text before IndexedDB returns the saved page.
    const earlyText = paper.innerText;
    ready = true;
    if (found && validDocument(found.data)) activate(found, found.data);
    else if (selectedId) activate({ id: selectedId }, emptyDocument());
    if (earlyText) replace(data.cursor, data.cursor, earlyText);
    else render(false);
    focusEditor();
  })();

  return async () => {
    closing = true;
    try {
      await initialization;
      await busy?.catch(() => {});
      await runTransition(flush);
    } catch (error) {
      closing = false;
      throw error;
    }
    clearTimeout(timer);
    ++recallGeneration;
    lifetime.abort();
    undo.length = redo.length = 0;
    app.remove();
  };
}

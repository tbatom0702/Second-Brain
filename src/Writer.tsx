import { useState, useEffect, useRef } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Image as Picture } from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import {
  Bold,
  Italic,
  Heading2,
  Heading3,
  CodeXml,
  List,
  ListOrdered,
  Quote,
  Table2,
  ImagePlus,
  Link2,
  Redo2,
  Undo2,
  Check,
  FileCode,
  PenLine,
  Minus,
} from "lucide-react";
import {
  type Entry,
  type Library,
  type StoredFile,
  storeNote,
  parseTags,
  save,
  levels,
} from "./data";
import { Properties } from "./Knowledge";
import { AssistTools } from "./AssistTools";
import { imagePath } from "./DocumentTools";
import { openDB } from "idb";
import "./editor.css";

const drafts = openDB("brain-editor", 1, {
  upgrade(d) {
    d.createObjectStore("drafts");
  },
});
const localImage = Picture.extend({
  renderHTML({ node }) {
    const src = node.attrs.src;
    return imagePath.test(src)
      ? ["img", { src, alt: node.attrs.alt || "插图" }]
      : ["span", { class: "blocked" }, "已阻止外部图片"];
  },
});
type Props = {
  initial: Entry;
  db: Library;
  commit: (lib: Library) => void;
  finish: (n?: Entry) => void;
};
export default function Writer({ initial, db, commit, finish }: Props) {
  const old = useRef(db.entries.find((n) => n.id === initial.id)).current;
  const slot = useRef(old?.id ?? "new");
  const editorRef = useRef<ReturnType<typeof useEditor>>(null);
  const [note, set] = useState(initial),
    [source, mode] = useState(() =>
      /^(?:\s*[-*+] \[[ xX]\]|\s*\[.+?\]:|\s*<\/?[a-zA-Z]|---\r?\n\w+:)/m.test(
        initial.body,
      ),
    ),
    [panel, menu] = useState(""),
    [query, filter] = useState("");
  const [status, report] = useState(old ? "已保存" : "尚未保存"),
    [busy, lock] = useState(false),
    [uploading, upload] = useState(false);
  const [dirty, mark] = useState(false),
    [ready, activate] = useState(false),
    [, change] = useState(0);
  const dbRef = useRef(db),
    live = useRef(initial),
    latest = useRef(0),
    pending = useRef(false);
  const form = useRef<HTMLFormElement>(null),
    file = useRef<HTMLInputElement>(null),
    slash = useRef(-1);
  const [index, highlight] = useState(0);
  function modify(patch: Partial<Entry>) {
    const value = { ...live.current, ...patch };
    live.current = value;
    set(value);
    mark(true);
    const serial = ++latest.current,
      key = slot.current;
    report("正在暂存…");
    drafts
      .then((d) => d.put("drafts", value, key))
      .then(() => {
        if (latest.current === serial) report("草稿已暂存");
      })
      .catch(() => report("浏览器暂存失败，请手动保存"));
  }
  function properties() {
    if (!form.current) return;
    const f = new FormData(form.current);
    modify({
      source: String(f.get("source")),
      tags: parseTags(String(f.get("tags"))),
      level: Number(f.get("level")),
      privacy: Number(f.get("privacy")),
    });
  }
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        link: { openOnClick: false, autolink: false },
        underline: false,
      }),
      Markdown,
      TableKit,
      localImage,
    ],
    content: initial.body,
    contentType: "markdown",
    editorProps: {
      attributes: {
        "aria-label": "笔记正文",
        role: "textbox",
        spellcheck: "false",
      },
      handlePaste(_, e) {
        const img = Array.from(e.clipboardData?.files || []).find((f) =>
          f.type.startsWith("image/"),
        );
        if (!img) return false;
        e.preventDefault();
        void insertImage(img);
        return true;
      },
      handleDrop(_, e) {
        const img = e.dataTransfer?.files[0];
        if (!img) return false;
        e.preventDefault();
        void insertImage(img);
        return true;
      },
    },
    onUpdate: ({ editor }) => modify({ body: editor.getMarkdown() }),
    onTransaction: () => change((v) => v + 1),
  });
  editorRef.current = editor;
  useEffect(() => {
    let active = true;
    drafts
      .then((d) => d.get("drafts", slot.current))
      .then((v: Entry | undefined) => {
        if (!active) return;
        if (
          v &&
          !db.entries.some((entry) => !old && entry.id === v.id) &&
          (!initial.file || old) &&
          confirm(
            "发现未提交的本机草稿「" +
              (v.title || "无标题") +
              "」，恢复到编辑器？",
          )
        ) {
          const restored = {
            ...v,
            id: initial.id,
            at: initial.at,
            folder: db.folders.includes(v.folder) ? v.folder : "",
          };
          live.current = restored;
          set(restored);
          mode(true);
          mark(true);
          report("草稿已恢复，请核对并手动保存");
          pending.current = true;
        }
        activate(true);
      })
      .catch(() => activate(true));
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    function guard(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);
  useEffect(() => {
    if (!dirty || !ready || busy || uploading || panel || pending.current)
      return;
    if (
      (note.level ?? 0) >= 4 ||
      (old?.level ?? 0) >= 4 ||
      !note.title.trim() ||
      (!note.body.trim() && !note.file)
    )
      return;
    const timer = setTimeout(() => void submit(false), 3000);
    return () => clearTimeout(timer);
  }, [note, dirty, busy, uploading, ready, panel]);
  async function submit(close: boolean) {
    if (busy || uploading) return;
    const prev = dbRef.current,
      n = live.current;
    const prior = prev.entries.find((x) => x.id === n.id);
    if (!dirty && prior) {
      if (close) finish(prior);
      return;
    }
    if (!n.title.trim() || (!n.body.trim() && !n.file))
      return report("请输入标题和正文");
    if ((n.tags?.length || 0) > 40 || n.tags?.some((t) => [...t].length > 40))
      return report("最多 40 个标签，每个不超过 40 字");
    if (
      (n.level ?? 0) >= 4 &&
      (!close || !confirm("确认本人已审核并归档为" + levels[n.level!] + "？"))
    )
      return;
    const serial = latest.current;
    lock(true);
    report("正在保存…");
    try {
      const at = Date.now(),
        value = {
          ...n,
          title: n.title.trim(),
          at,
          created: prior?.created ?? prior?.at ?? at,
        };
      const next = await save(
        {
          ...prev,
          entries: [value, ...prev.entries.filter((x) => x.id !== n.id)],
          history: prior ? [prior, ...prev.history] : prev.history,
        },
        prev,
      );
      dbRef.current = next;
      commit(next);
      const key = slot.current;
      slot.current = n.id;
      // 保存期间仍允许输入。首次入库后将新改动迁移到对应笔记的草稿。
      if (latest.current !== serial && key !== n.id) {
        live.current = { ...live.current, file: next.entries[0].file };
        const draft = live.current;
        void drafts
          .then(async (d) => {
            await d.put("drafts", draft, n.id);
            await d.delete("drafts", key);
          })
          .catch(() => report("浏览器暂存失败，请手动保存"));
      }
      if (latest.current === serial) {
        live.current = next.entries[0];
        set(next.entries[0]);
        mark(false);
        report("已保存至本机");
        await drafts
          .then((d) => d.delete("drafts", key))
          .catch(() => report("已入库，本机草稿清理失败"));
        if (close && latest.current === serial) finish(next.entries[0]);
      }
    } catch (e) {
      pending.current = true;
      report((e as Error).message + " · 请保留草稿并重试");
    } finally {
      lock(false);
    }
  }
  async function insertImage(f: File) {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return;
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(f.type) ||
      f.size > 12 * 1024 * 1024
    )
      return report("支持 12 MB 以内的 PNG、JPEG 和 WebP");
    upload(true);
    try {
      const sample = await createImageBitmap(f);
      sample.close();
      const stored = await storeNote({ ...live.current, file: f });
      const digest = (stored.file as StoredFile).digest;
      editor
        .chain()
        .focus()
        .setImage({ src: "/api/images/" + digest, alt: "插图" })
        .run();
    } catch {
      report("图片无法解析或上传失败");
    } finally {
      upload(false);
    }
  }
  if (!editor || !ready) return <p>正在加载编辑器…</p>;
  const { from, to, empty } = editor.state.selection;
  const selection = empty ? "" : editor.state.doc.textBetween(from, to, "\n");
  const chain = () => editor.chain().focus();
  const commands = [
    [
      "二级标题",
      Heading2,
      () => chain().toggleHeading({ level: 2 }).run(),
      "heading",
    ],
    [
      "三级标题",
      Heading3,
      () => chain().toggleHeading({ level: 3 }).run(),
      "heading",
    ],
    ["加粗", Bold, () => chain().toggleBold().run(), "bold"],
    ["斜体", Italic, () => chain().toggleItalic().run(), "italic"],
    ["项目列表", List, () => chain().toggleBulletList().run(), "bulletList"],
    [
      "有序列表",
      ListOrdered,
      () => chain().toggleOrderedList().run(),
      "orderedList",
    ],
    ["引用块", Quote, () => chain().toggleBlockquote().run(), "blockquote"],
    ["代码块", CodeXml, () => chain().toggleCodeBlock().run(), "codeBlock"],
    [
      "表格",
      Table2,
      () =>
        chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
      "table",
    ],
    ["插入图片", ImagePlus, () => file.current?.click(), "image"],
    [
      "关联笔记",
      Link2,
      () => {
        filter("");
        menu("link");
      },
      "link",
    ],
    [
      "分隔线",
      Minus,
      () => chain().setHorizontalRule().run(),
      "horizontalRule",
    ],
  ] as const;
  function execute(i: number) {
    if (panel === "slash" && slash.current >= 0) {
      const from = slash.current;
      if (editor!.state.doc.textBetween(from, from + 1) === "/")
        editor!.commands.deleteRange({ from, to: from + 1 });
    }
    menu("");
    commands[i][2]();
  }
  function switchMode() {
    menu("");
    if (source)
      editor!.commands.setContent(note.body, {
        contentType: "markdown",
        emitUpdate: false,
      });
    mode(!source);
  }
  function discard() {
    if (dirty && !confirm("放弃尚未提交的改动？已自动保存的版本将保留。"))
      return;
    if (dirty) void drafts.then((d) => d.delete("drafts", slot.current));
    finish(dbRef.current.entries.find((n) => n.id === initial.id));
  }
  return (
    <form
      ref={form}
      className="writer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(true);
      }}
      onKeyDownCapture={(e) => {
        if (e.nativeEvent.isComposing) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          if ((e.target as Element).closest(".aiReview")) return;
          void submit(true);
          return;
        }
        if (e.key === "Escape" && panel) {
          e.preventDefault();
          menu("");
          return;
        }
        if (!editor.view.dom.contains(e.target as Node)) return;
        if (panel === "slash") {
          if (
            e.key === "ArrowDown" ||
            e.key === "ArrowUp" ||
            e.key === "Enter"
          ) {
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "Enter") execute(index);
            else
              highlight(
                (index + (e.key === "ArrowUp" ? -1 : 1) + commands.length) %
                  commands.length,
              );
            return;
          }
          menu("");
        }
        if (
          e.key === "/" &&
          !editor.isActive("codeBlock") &&
          editor.state.selection.empty &&
          editor.state.selection.$from.parentOffset === 0
        ) {
          slash.current = editor.state.selection.from;
          highlight(0);
          menu("slash");
        }
      }}
    >
      <div className="writerHead">
        <select
          aria-label="分类"
          value={note.folder}
          onChange={(e) => modify({ folder: e.target.value })}
        >
          <option value="">未分类 · 收件箱</option>
          {db.folders.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <span className="spacer" />
        {!old && !note.file && (
          <select
            aria-label="采集来源"
            value={note.source || "随手记录"}
            onChange={(e) =>
              modify({
                source: e.target.value,
                folder: db.routes?.[e.target.value] || "",
              })
            }
          >
            {["随手记录", "网页收藏"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        <button type="button" onClick={switchMode}>
          {source ? <PenLine /> : <FileCode />}
          {source ? "富文本" : "源码"}
        </button>
        <button type="button" disabled={busy || uploading} onClick={discard}>
          关闭
        </button>
        <button className="primary" disabled={busy || uploading}>
          <Check />
          {(note.level ?? 0) >= 4 ? "确认归档" : "保存"}
        </button>
      </div>
      <input
        className="writingTitle"
        value={note.title}
        aria-label="标题"
        placeholder="无标题笔记"
        onChange={(e) => modify({ title: e.target.value })}
      />
      <div onChange={properties}>
        <Properties
          key={
            !old && !note.file && note.source === "网页收藏" ? "web" : "note"
          }
          item={note}
        />
      </div>
      <input
        type="file"
        ref={file}
        hidden
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void insertImage(f);
          e.target.value = "";
        }}
      />
      {!source && (
        <div className="writingTools">
          {commands.map(([label, Icon, , active], i) => (
            <button
              type="button"
              key={label}
              title={label}
              aria-label={label}
              className={
                editor.isActive(
                  active,
                  active === "heading" ? { level: i + 2 } : {},
                )
                  ? "on"
                  : ""
              }
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execute(i)}
            >
              <Icon />
            </button>
          ))}
          <span className="spacer" />
          <button
            type="button"
            title="撤销"
            onClick={() => chain().undo().run()}
          >
            <Undo2 />
          </button>
          <button
            type="button"
            title="重做"
            onClick={() => chain().redo().run()}
          >
            <Redo2 />
          </button>
          {editor.isActive("table") && (
            <div className="tableTools">
              <button type="button" onClick={() => chain().addRowAfter().run()}>
                加行
              </button>
              <button
                type="button"
                onClick={() => chain().addColumnAfter().run()}
              >
                加列
              </button>
              <button type="button" onClick={() => chain().deleteRow().run()}>
                删行
              </button>
              <button
                type="button"
                onClick={() => chain().deleteColumn().run()}
              >
                删列
              </button>
              <button type="button" onClick={() => chain().deleteTable().run()}>
                移除表格
              </button>
            </div>
          )}
        </div>
      )}
      {!source && (
        <AssistTools
          note={note}
          folders={db.folders}
          blocked={
            dirty ||
            busy ||
            uploading ||
            !dbRef.current.entries.some((n) => n.id === note.id)
          }
          target={selection.trim() ? { text: selection, from, to } : undefined}
          apply={(target, task, result, attrs) => {
            if (attrs) {
              const tags = form.current?.elements.namedItem(
                "tags",
              ) as HTMLInputElement;
              tags.value = attrs.tags!.join("，");
              modify(attrs);
              return;
            }
            const { state, view } = editor;
            if (task === "全文摘要") {
              const inserted = editor.commands.insertContentAt(0, [
                {
                  type: "heading",
                  attrs: { level: 2 },
                  content: [{ type: "text", text: "摘要" }],
                },
                ...result.split(/\n+/).map((text) => ({
                  type: "paragraph",
                  content: [{ type: "text", text }],
                })),
              ]);
              if (!inserted) throw Error("无法插入，请复制摘要");
              return;
            }
            const start = state.doc.resolve(target.from),
              end = state.doc.resolve(target.to);
            if (
              !start.sameParent(end) ||
              state.doc.textBetween(target.from, target.to) !== target.text ||
              state.doc.resolve(target.from).parent.type.name === "codeBlock"
            )
              throw Error("请在同一普通段落内选取文字");
            view.dispatch(
              state.tr.insertText(
                result.replace(/\s*\n+\s*/g, " "),
                target.from,
                target.to,
              ),
            );
          }}
        />
      )}
      <div className="paper">
        {panel && (
          <div className="commands">
            {panel === "slash" ? (
              commands.map(([label, Icon], i) => (
                <button
                  key={label}
                  className={index === i ? "on" : ""}
                  onMouseDown={(e) => e.preventDefault()}
                  type="button"
                  onClick={() => execute(i)}
                >
                  <Icon />
                  {label}
                </button>
              ))
            ) : (
              <>
                <input
                  autoFocus
                  placeholder="搜索要关联的笔记"
                  value={query}
                  onChange={(e) => filter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                  }}
                />
                {db.entries
                  .filter(
                    (n) =>
                      !n.trash && n.id !== note.id && n.title.includes(query),
                  )
                  .map((n) => (
                    <button
                      type="button"
                      key={n.id}
                      onClick={() => {
                        chain()
                          .insertContent({
                            type: "text",
                            text: n.title,
                            marks: [
                              {
                                type: "link",
                                attrs: { href: "#note-" + n.id },
                              },
                            ],
                          })
                          .run();
                        menu("");
                      }}
                    >
                      {n.title}
                      <small>{n.folder || "收件箱"}</small>
                    </button>
                  ))}
              </>
            )}
            <button type="button" onClick={() => menu("")}>
              收起
            </button>
          </div>
        )}
        {source ? (
          <textarea
            aria-label="Markdown 源码"
            value={note.body}
            onChange={(e) => modify({ body: e.target.value })}
          />
        ) : (
          <div className="writeScroll" onMouseDown={() => menu("")}>
            <EditorContent className="prose" editor={editor} />
          </div>
        )}
      </div>
      <div className="writerFoot">
        <small role="status">{uploading ? "上传图片中…" : status}</small>
        <small>
          {note.file ? note.file.name + " · " : ""}
          {note.body.replace(/\s/g, "").length} 字
        </small>
      </div>
    </form>
  );
}

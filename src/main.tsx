import { useState, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import Markdown from "react-markdown";
import {
  BookOpen,
  LibraryBig,
  Search,
  Plus,
  Star,
  Trash2,
  Inbox,
  Folder,
  FileText,
  FileUp,
  PanelLeft,
  LayoutGrid,
  List,
  ArrowDownUp,
  RotateCcw,
  X,
  Download,
  History,
  PencilLine,
  Files,
  HardDrive,
  Layers3,
  Sparkles,
  ChevronRight,
  FileImage,
  Headphones,
} from "lucide-react";
import { load, save, type Entry, type Library } from "./data";
import { Hills } from "./Hills";
import "./style.css";

const pages = ["全部知识", "收件箱", "我的收藏", "回收站"];
const icons = [LibraryBig, Inbox, Star, Trash2];
const types = ["全部", "笔记", "文件", "图片", "音频"];
const kind = (n: Entry) =>
  !n.file
    ? 1
    : n.file.type.startsWith("image/")
      ? 3
      : n.file.type.startsWith("audio/")
        ? 4
        : 2;
const date = (t: number) =>
  new Date(t).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
const empty = (): Entry => ({
  id: crypto.randomUUID(),
  title: "",
  body: "",
  at: Date.now(),
  folder: "",
});
function Preview({ file }: { file: File }) {
  const [url, set] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(file);
    set(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  if (!url) return null;
  return (
    <>
      {file.type === "application/pdf" ? (
        <iframe title={file.name} src={url} />
      ) : file.type.startsWith("image/") ? (
        <img alt={file.name} src={url} />
      ) : file.type.startsWith("audio/") ? (
        <audio controls src={url} />
      ) : null}
      <a download={file.name} href={url}>
        下载原件 · {file.name}
      </a>
    </>
  );
}
function App({ initial }: { initial: Library }) {
  const [db, set] = useState(initial),
    [page, go] = useState(0),
    [q, query] = useState(""),
    [tab, type] = useState(0),
    [grid, layout] = useState(false),
    [asc, order] = useState(false);
  const [modal, show] = useState(""),
    [item, pick] = useState(empty),
    [menu, toggle] = useState(false),
    [error, warn] = useState(""),
    [busy, lock] = useState(false);
  const search = useRef<HTMLInputElement>(null),
    upload = useRef<HTMLInputElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const folder = db.folders[page - 4],
    name = folder || pages[page];
  const active = db.entries.filter((n) => !n.trash);
  const scope = (i: number) =>
    i === 3
      ? db.entries.filter((n) => n.trash)
      : active.filter(
          (n) =>
            i === 0 ||
            (i === 1
              ? !n.folder
              : i === 2
                ? n.star
                : n.folder === db.folders[i - 4]),
        );
  const matches = scope(page).filter((n) =>
    (n.title + " " + n.body + " " + (n.file?.name || ""))
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  );
  const visible = matches
    .filter((n) => !tab || kind(n) === tab)
    .sort((a, b) => (asc ? a.at - b.at : b.at - a.at));
  function nav(i: number) {
    go(i);
    query("");
    type(0);
    toggle(false);
  }
  function open(m = "", n?: Entry) {
    if (n) pick(n);
    warn("");
    show(m);
    toggle(false);
  }
  useEffect(() => {
    if (modal) dialog.current?.showModal();
    else dialog.current?.close();
  }, [modal]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !modal) {
        e.preventDefault();
        search.current?.focus();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [modal]);
  async function commit(data: Library, done: () => void) {
    if (busy) return;
    lock(true);
    try {
      set(await save(data));
      warn("");
      done();
    } catch (e) {
      warn(
        e instanceof Error && e.message.startsWith("其他")
          ? e.message
          : "未保存，请检查浏览器存储空间。",
      );
    } finally {
      lock(false);
    }
  }
  function update(n: Entry, edit = false) {
    const old = db.entries.find((v) => v.id === n.id);
    const next = { ...n, title: n.title.trim(), at: edit ? Date.now() : n.at };
    if (edit && (!next.title || (!next.body.trim() && !next.file)))
      return warn("请填写标题和正文，或附上文件。");
    commit(
      {
        ...db,
        entries: [next, ...db.entries.filter((v) => v.id !== n.id)],
        history: edit && old ? [old, ...db.history] : db.history,
      },
      () => {
        if (edit) {
          nav(0);
          open("阅读", next);
        } else open();
      },
    );
  }
  async function importFile(f: File) {
    if (f.size > 50 * 1024 ** 2) return warn("单个文件不能超过 50 MB。");
    try {
      const text = /\.(md|txt)$/i.test(f.name) ? await f.text() : "";
      open("编辑", {
        ...empty(),
        folder: folder || "",
        title: f.name,
        body: text,
        file: f,
      });
    } catch {
      warn("文件无法读取，请重新选择。");
    }
  }
  function exportNotes() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(db, (k, v) => (k === "file" ? v.name : v), 2)], {
        type: "application/json",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "第二大脑-文字与版本.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  function row(i: number) {
    const Icon = icons[i] || Folder;
    return (
      <button
        key={i}
        className={page === i ? "selected" : ""}
        onClick={() => nav(i)}
      >
        <Icon size={18} className={i >= 4 ? "c" + (i % 4) : ""} />
        {pages[i] || db.folders[i - 4]}
        <small>{scope(i).length}</small>
      </button>
    );
  }
  return (
    <>
      {menu && <div className="veil" onClick={() => toggle(false)} />}
      <aside className={menu ? "switched" : ""}>
        <div className="brand">
          <b>
            <Layers3 />
          </b>
          第二大脑
        </div>
        <nav>
          {pages.map((_, i) => row(i))}
          <button onClick={() => open("助手")}>
            <Sparkles size={18} />
            AI 对话<small>待接入</small>
          </button>
          <div className="section">
            知识分类
            <button title="新建分类" onClick={() => open("分类")}>
              <Plus size={17} />
            </button>
          </div>
          {db.folders.map((_, i) => row(i + 4))}
        </nav>
        <button className="local" onClick={() => open("存储")}>
          <HardDrive size={19} />
          <span>
            浏览器本地存储<small>原型版 · v0.1</small>
          </span>
          <ChevronRight size={15} />
        </button>
      </aside>
      <main className={menu ? "wide" : ""}>
        <header>
          <button title="切换导航" onClick={() => toggle(!menu)}>
            <PanelLeft size={19} />
          </button>
          <label>
            <Search size={18} />
            <input
              aria-label="搜索知识"
              ref={search}
              value={q}
              onChange={(e) => query(e.target.value)}
              placeholder={"搜索" + name + "…"}
            />
            {q ? (
              <button title="清空搜索" onClick={() => query("")}>
                <X size={16} />
              </button>
            ) : (
              <kbd>Ctrl K</kbd>
            )}
          </label>
          <input
            hidden
            type="file"
            ref={upload}
            accept=".md,.txt,.pdf,.jpg,.jpeg,.png,.webp,.mp3,.wav,.m4a"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importFile(f);
              e.target.value = "";
            }}
          />
          <button
            className="outline"
            title="导入文件"
            onClick={() => upload.current?.click()}
          >
            <FileUp size={17} />
            <span>导入文件</span>
          </button>
          <button
            className="primary"
            title="新建笔记"
            onClick={() => open("编辑", { ...empty(), folder: folder || "" })}
          >
            <Plus size={18} />
            新建笔记
          </button>
        </header>
        <section>
          <div className="banner">
            <Hills />
            <div>
              <h1>{name}</h1>
              <p>
                {scope(page).length} 条记录　·　
                {scope(page).filter((n) => n.star).length} 条收藏
              </p>
            </div>
          </div>
          {error && !modal && <p role="alert">{error}</p>}
          <div className="tools">
            <div className="tabs">
              {types.map((t, i) => (
                <button
                  key={t}
                  className={tab === i ? "on" : ""}
                  onClick={() => type(i)}
                >
                  {t}
                </button>
              ))}
            </div>
            <button title="切换时间顺序" onClick={() => order(!asc)}>
              <ArrowDownUp size={16} />
              {asc ? "最早更新" : "最近更新"}
            </button>
            <div className="switch">
              {[List, LayoutGrid].map((Icon, i) => (
                <button
                  key={i}
                  title={i ? "网格" : "列表"}
                  className={grid === !!i ? "on" : ""}
                  onClick={() => layout(!!i)}
                >
                  <Icon size={17} />
                </button>
              ))}
            </div>
          </div>
          <div className={grid ? "grid" : "rows"}>
            {!grid && (
              <div className="line legend">
                <span>标题</span>
                <span>分类</span>
                <span>更新时间</span>
              </div>
            )}
            {visible.map((n) => {
              const Icon = [Files, FileText, BookOpen, FileImage, Headphones][
                kind(n)
              ];
              const color = "c" + ((db.folders.indexOf(n.folder) + 4) % 4);
              return (
                <div className="line entry" key={n.id}>
                  <button className="read" onClick={() => open("阅读", n)}>
                    <b className={color}>
                      <Icon size={21} />
                    </b>
                    <span>
                      <strong>{n.title}</strong>
                      <small>{n.body.split("\n")[0] || n.file?.name}</small>
                    </span>
                  </button>
                  <span className={"badge " + color}>
                    {n.folder || "未分类"}
                  </span>
                  <time>{date(n.at)}</time>
                  {n.trash ? (
                    <button
                      title="恢复"
                      onClick={() => update({ ...n, trash: false })}
                    >
                      <RotateCcw size={17} />
                    </button>
                  ) : (
                    <button
                      title={n.star ? "取消收藏" : "收藏"}
                      onClick={() => update({ ...n, star: !n.star })}
                    >
                      <Star
                        size={18}
                        fill={n.star ? "#f4b637" : "none"}
                        color={n.star ? "#efab25" : "#abb6b6"}
                      />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {!visible.length && (
            <div className="empty">
              {q
                ? "没有找到相关记录，试试其他关键词。"
                : page === 3
                  ? "回收站为空"
                  : "这里还没有记录，可以新建笔记或导入文件。"}
            </div>
          )}
        </section>
      </main>
      <dialog
        ref={dialog}
        onCancel={(e) => {
          e.preventDefault();
          if (!busy && modal !== "编辑") open();
        }}
      >
        <div className="head">
          <strong>
            {modal === "编辑"
              ? item.title
                ? "编辑记录"
                : "新建笔记"
              : modal === "分类"
                ? "新建分类"
                : modal === "助手"
                  ? "AI 对话"
                  : modal === "存储"
                    ? "本地资料"
                    : modal === "历史"
                      ? "历史版本"
                      : item.folder || "未分类"}
          </strong>
          <button
            disabled={busy}
            title="关闭"
            onClick={() => {
              if (modal !== "编辑" || confirm("放弃未保存的编辑？")) open();
            }}
          >
            <X size={20} />
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {modal === "编辑" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              update(item, true);
            }}
          >
            <input
              aria-label="标题"
              value={item.title}
              placeholder="笔记标题"
              onChange={(e) => pick({ ...item, title: e.target.value })}
            />
            <select
              aria-label="分类"
              value={item.folder}
              onChange={(e) => pick({ ...item, folder: e.target.value })}
            >
              <option value="">未分类 · 收件箱</option>
              {db.folders.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
            <textarea
              value={item.body}
              placeholder="写下你的想法，支持 Markdown…"
              onChange={(e) => pick({ ...item, body: e.target.value })}
            />
            {item.file && <small>附件 · {item.file.name}</small>}
            <button className="primary" disabled={busy}>
              保存
            </button>
          </form>
        )}
        {modal === "阅读" && (
          <>
            <div className="actions">
              {!item.trash && (
                <>
                  <button onClick={() => open("编辑")}>
                    <PencilLine size={16} />
                    编辑
                  </button>
                  <button onClick={() => open("历史")}>
                    <History size={16} />
                    历史版本
                  </button>
                  <button onClick={() => update({ ...item, trash: true })}>
                    <Trash2 size={16} />
                    移入回收站
                  </button>
                </>
              )}
              {item.trash && (
                <button onClick={() => update({ ...item, trash: false })}>
                  恢复
                </button>
              )}
            </div>
            <article>
              <h1>{item.title}</h1>
              <small>{new Date(item.at).toLocaleString("zh-CN")}</small>
              {item.file && <Preview file={item.file} />}
              <Markdown
                skipHtml
                components={{
                  img: () => null,
                  a: ({ href, children }) => (
                    <a href={href} target="_blank" rel="noreferrer">
                      {children}
                    </a>
                  ),
                }}
              >
                {item.body}
              </Markdown>
            </article>
          </>
        )}
        {modal === "历史" && (
          <>
            <button onClick={() => open("阅读")}>返回当前版本</button>
            {!db.history.some((h) => h.id === item.id) && <p>尚无历史版本。</p>}
            {db.history
              .filter((h) => h.id === item.id)
              .map((h, i) => (
                <details key={i}>
                  <summary>
                    {new Date(h.at).toLocaleString("zh-CN")} · {h.title}
                  </summary>
                  <pre>{h.body}</pre>
                </details>
              ))}
          </>
        )}
        {modal === "分类" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = String(
                new FormData(e.currentTarget).get("folder"),
              ).trim();
              if (!f || [...pages, ...db.folders].includes(f))
                return warn("请输入未使用的分类名称。");
              commit({ ...db, folders: [...db.folders, f] }, () => {
                nav(db.folders.length + 4);
                open();
              });
            }}
          >
            <input name="folder" maxLength={18} placeholder="分类名称" />
            <button className="primary" disabled={busy}>
              创建分类
            </button>
          </form>
        )}
        {modal === "助手" && (
          <p>
            尚未连接商用 AI
            接口。当前可以使用顶部搜索框查找标题和正文。没有资料发送给模型。
          </p>
        )}
        {modal === "存储" && (
          <>
            <p>
              资料仅保存在当前浏览器的此站点中。清除站点数据会丢失记录。起始内容整理自项目讨论。
            </p>
            <p>
              导出包含文字、历史版本、回收站和附件名称。附件原件请在阅读页单独下载。
            </p>
            <button className="primary" onClick={exportNotes}>
              <Download size={16} />
              导出文字与版本
            </button>
          </>
        )}
      </dialog>
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
load()
  .then((initial) => root.render(<App initial={initial} />))
  .catch(() =>
    root.render("无法打开本地资料，请允许浏览器使用站点存储后重试。"),
  );

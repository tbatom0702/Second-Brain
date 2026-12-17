import { Manager } from "./AI";
import "./ai.css";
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
import { Assistant } from "./Assistant";
import {
  Sun,
  Moon,
  BookMarked,
  PanelsTopLeft,
  Cpu,
  Sprout,
  Ellipsis,
  Maximize,
  Minimize,
  Network,
  Bold,
  Heading2,
  Quote,
} from "lucide-react";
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
function Preview({ file }: { file: NonNullable<Entry["file"]> }) {
  const [url, set] = useState("");
  useEffect(() => {
    let url = "",
      active = true;
    set("");
    const media =
      /^(image\/(png|jpeg|webp)|audio\/(wav|mpeg|mp4|x-wav)|application\/pdf)$/.test(
        file.type,
      )
        ? file.type
        : "application/octet-stream";
    async function preview() {
      const data =
        file instanceof File
          ? file
          : await fetch("/api/files/" + file.digest).then((r) => {
              if (!r.ok) throw Error();
              return r.blob();
            });
      if (active) {
        url = URL.createObjectURL(new Blob([data], { type: media }));
        set(url);
      }
    }
    preview().catch(() => {
      if (active) set("failed");
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);
  if (url === "failed") return <p role="alert">附件读取失败，请刷新重试。</p>;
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
// 将 Markdown 块的位置映射到原文行号，重复段落也能独立定位。
function annotateLines() {
  return (tree: import("hast").Root) => {
    function walk(node: import("hast").Root | import("hast").Element) {
      for (const child of node.children) {
        if (child.type !== "element") continue;
        if (
          child.position &&
          /^(p|li|h[1-6]|pre|blockquote)$/.test(child.tagName)
        ) {
          child.properties["data-start"] = child.position.start.line;
          child.properties["data-end"] = child.position.end.line;
        }
        walk(child);
      }
    }
    walk(tree);
  };
}
function App({ initial }: { initial: Library }) {
  const [aiVersion, refreshAI] = useState(0);
  const [focus, immerse] = useState(false);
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
    choose("");
    if (focus) full(false);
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
        find();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [modal, focus]);
  async function commit(data: Library, done: () => void) {
    if (busy) return;
    lock(true);
    try {
      set(await save(data, db));
      warn("");
      done();
    } catch (e) {
      warn(
        e instanceof Error && e.message.startsWith("其他")
          ? e.message
          : "保存失败，请检查本机后端和数据库。",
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
          open();
          read(next);
        } else {
          if (old?.trash !== next.trash) choose("");
          open();
        }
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
  const [current, choose] = useState(
    initial.entries.filter((n) => !n.trash).sort((a, b) => b.at - a.at)[0]
      ?.id || "",
  );
  const doc = db.entries.find((n) => n.id === current);
  const [dark, theme] = useState(localStorage.getItem("theme") === "dark");
  const [help, setHelp] = useState(
    window.innerWidth >= 1100 &&
      localStorage.getItem("assistantOpen") === "true",
  );
  function assist(show: boolean) {
    if (window.innerWidth >= 1100)
      localStorage.setItem("assistantOpen", String(show));
    setHelp(show);
  }
  useEffect(() => {
    const wide = window.matchMedia("(min-width:1100px)");
    const drawer = window.matchMedia("(max-width:820px)");
    const reset = () => {
      setHelp(wide.matches && localStorage.getItem("assistantOpen") === "true");
      toggle(false);
    };
    wide.addEventListener("change", reset);
    drawer.addEventListener("change", reset);
    return () => {
      wide.removeEventListener("change", reset);
      drawer.removeEventListener("change", reset);
    };
  }, []);
  const [expanded, expand] = useState<string[]>(
    doc?.folder ? [doc.folder] : [],
  );
  const [extra, more] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [preview, render] = useState(false);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [dark]);
  useEffect(() => {
    if (modal === "编辑") render(false);
  }, [modal]);
  useEffect(() => {
    viewport.current?.scrollTo(0, 0);
    more(false);
  }, [current, page]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !modal) {
        immerse(false);
        more(false);
        toggle(false);
        if (window.innerWidth < 1100) assist(false);
      }
    };
    const sync = () => {
      if (!document.fullscreenElement) immerse(false);
    };
    document.addEventListener("fullscreenchange", sync);
    window.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      window.removeEventListener("keydown", escape);
    };
  }, [modal]);
  function full(on: boolean) {
    immerse(on);
    if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen();
  }
  const [citation, jump] = useState<{ id: string; line: number }>();
  useEffect(() => {
    if (!citation || citation.id !== current) return;
    const line = citation.line;
    const target =
      Array.from(
        viewport.current?.querySelectorAll<HTMLElement>("[data-start]") || [],
      )
        .reverse()
        .find(
          (el) =>
            Number(el.dataset.start) <= line && Number(el.dataset.end) >= line,
        ) ?? viewport.current?.querySelector("article h1");
    target?.scrollIntoView({ block: "center" });
    target?.classList.add("located");
    const timer = setTimeout(() => target?.classList.remove("located"), 3500);
    return () => {
      clearTimeout(timer);
      target?.classList.remove("located");
    };
  }, [citation, current]);
  function read(n: Entry, line?: number) {
    jump(line === undefined ? undefined : { id: n.id, line });
    choose(n.id);
    toggle(false);
    more(false);
    warn("");
    if (n.folder && !expanded.includes(n.folder))
      expand([...expanded, n.folder]);
    if (window.innerWidth < 1100) assist(false);
  }
  function find() {
    nav(0);
    requestAnimationFrame(() => search.current?.focus());
  }
  function insert(mark: string, end = "") {
    const el = editor.current;
    if (!el) return;
    const a = el.selectionStart,
      b = el.selectionEnd;
    pick({
      ...item,
      body:
        item.body.slice(0, a) +
        mark +
        item.body.slice(a, b) +
        end +
        item.body.slice(b),
    });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + mark.length, b + mark.length);
    });
  }
  function row(i: number) {
    const Icon =
      icons[i] || [BookMarked, PanelsTopLeft, Cpu, Sprout][i - 4] || Folder;
    const label = pages[i] || db.folders[i - 4];
    const unfolded = expanded.includes(label);
    return (
      <div key={i}>
        <div className={"row " + (!doc && page === i ? "selected" : "")}>
          {i >= 4 && (
            <button
              title={(unfolded ? "折叠" : "展开") + label}
              aria-expanded={unfolded}
              onClick={() =>
                expand(
                  unfolded
                    ? expanded.filter((f) => f !== label)
                    : [...expanded, label],
                )
              }
            >
              <ChevronRight className={unfolded ? "down" : ""} />
            </button>
          )}
          <button onClick={() => nav(i)}>
            <Icon className={i >= 4 ? "folder tone" + (i % 4) : undefined} />
            <span>{label}</span>
            <small>{scope(i).length}</small>
          </button>
        </div>
        {i >= 4 && unfolded && (
          <div className="branch">
            {scope(i).map((n) => (
              <button
                key={n.id}
                title={n.title}
                className={doc?.id === n.id ? "selected" : ""}
                onClick={() => read(n)}
              >
                {kind(n) === 4 ? <Headphones /> : <FileText />}
                <span>{n.title}</span>
              </button>
            ))}
            {!scope(i).length && <small>暂无笔记</small>}
          </div>
        )}
      </div>
    );
  }
  const related =
    doc && doc.folder
      ? active.filter((n) => n.folder === doc.folder && n.id !== doc.id)
      : [];
  return (
    <>
      <div
        className={
          "desk" +
          (menu ? " toggle" : "") +
          (help ? " help" : "") +
          (focus ? " focus" : "")
        }
      >
        <button
          className="veil"
          aria-label="收起面板"
          onClick={() => {
            if (menu) toggle(false);
            else assist(false);
          }}
        />
        <aside className="rail">
          <div className="brand">
            <span>
              <Layers3 />
            </span>
            第二大脑
            <button title="折叠导航" onClick={() => toggle(!menu)}>
              <PanelLeft />
            </button>
          </div>
          <div className="quick">
            <button onClick={find}>
              <Search />
              搜索知识<kbd>Ctrl K</kbd>
            </button>
            <div>
              <button
                className="primary"
                onClick={() =>
                  open("编辑", {
                    ...empty(),
                    folder: doc?.folder || folder || "",
                  })
                }
              >
                <Plus />
                新建笔记
              </button>
              <button title="导入文件" onClick={() => upload.current?.click()}>
                <FileUp />
              </button>
            </div>
          </div>
          <nav>
            {[0, 1].map(row)}
            <div className="section">
              <button className="starred" onClick={() => nav(2)}>
                我的收藏 <ChevronRight />
              </button>
            </div>
            <div className="branch favorites">
              {active
                .filter((n) => n.star)
                .slice(0, 4)
                .map((n) => (
                  <button key={n.id} title={n.title} onClick={() => read(n)}>
                    <Star />
                    <span>{n.title}</span>
                  </button>
                ))}
              {!active.some((n) => n.star) && (
                <small>点击文档上方的星标收藏</small>
              )}
            </div>
            <div className="section">
              知识库
              <button title="新建分类" onClick={() => open("分类")}>
                <Plus />
              </button>
            </div>
            {db.folders.map((_, i) => row(i + 4))}
          </nav>
          <footer>
            <button className="aiSettings" onClick={() => open("模型")}>
              <Sparkles />
              AI 管理中心
            </button>
            {row(3)}
            <div>
              <button title="本地资料与导出" onClick={() => open("存储")}>
                <HardDrive />
                本机数据库
              </button>
              <button
                title={dark ? "切换浅色" : "切换深色"}
                onClick={() => theme(!dark)}
              >
                {dark ? <Sun /> : <Moon />}
              </button>
            </div>
          </footer>
        </aside>
        <main>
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
          <header className="bar">
            <button
              className="reopen"
              title="打开导航"
              onClick={() => {
                toggle(!menu);
                if (window.innerWidth < 1100) assist(false);
              }}
            >
              <PanelLeft />
            </button>
            <button
              className="crumb"
              onClick={() =>
                nav(
                  doc?.trash
                    ? 3
                    : doc
                      ? doc.folder
                        ? db.folders.indexOf(doc.folder) + 4
                        : 1
                      : 0,
                )
              }
            >
              <Folder />
              {doc?.trash ? "回收站" : doc ? doc.folder || "收件箱" : name}
            </button>
            {doc && (
              <>
                <ChevronRight className="sep" />
                <span className="title">{doc.title}</span>
              </>
            )}
            <span className="spacer" />
            {doc && !doc.trash && (
              <>
                <button
                  title={doc.star ? "取消收藏" : "收藏"}
                  onClick={() => update({ ...doc, star: !doc.star })}
                >
                  <Star className={doc.star ? "gold" : ""} />
                </button>
                <button
                  className="editAction"
                  title="编辑"
                  onClick={() => open("编辑", doc)}
                >
                  <PencilLine />
                  <span className="caption">编辑</span>
                </button>
              </>
            )}
            {doc?.trash && (
              <button onClick={() => update({ ...doc, trash: false })}>
                恢复
              </button>
            )}
            {doc && (
              <button
                title={focus ? "退出沉浸阅读" : "沉浸阅读"}
                onClick={() => full(!focus)}
              >
                {focus ? <Minimize /> : <Maximize />}
              </button>
            )}
            {!help && !focus && (
              <button
                title="AI 助手"
                className="accent"
                onClick={() => assist(true)}
              >
                <Sparkles />
                <span className="caption">AI 助手</span>
              </button>
            )}
            {doc && (
              <button title="更多操作" onClick={() => more(!extra)}>
                <Ellipsis />
              </button>
            )}
            {extra && doc && (
              <>
                <div className="dismiss" onClick={() => more(false)} />
                <div className="popover">
                  <button
                    onClick={() => {
                      more(false);
                      open("历史", doc);
                    }}
                  >
                    <History />
                    历史版本
                  </button>
                  {!doc.trash && (
                    <button
                      onClick={() => {
                        more(false);
                        update({ ...doc, trash: true });
                      }}
                    >
                      <Trash2 />
                      移入回收站
                    </button>
                  )}
                </div>
              </>
            )}
          </header>
          <div ref={viewport} className="viewport">
            {error && !modal && <p role="alert">{error}</p>}
            {doc ? (
              <article>
                <h1>{doc.title}</h1>
                <div className="meta">
                  {doc.folder || "未分类"} <i /> 更新于 {date(doc.at)} <i />{" "}
                  {doc.body.replace(/\s/g, "").length} 字
                </div>
                {doc.file && <Preview file={doc.file} />}
                <div className="prose">
                  <Markdown
                    rehypePlugins={[annotateLines]}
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
                    {doc.body}
                  </Markdown>
                </div>
                {!!related.length && !doc.trash && (
                  <div className="related">
                    <small>
                      <Network />
                      同分类笔记
                    </small>
                    {related.map((n) => (
                      <button key={n.id} onClick={() => read(n)}>
                        <FileText />
                        {n.title}
                        <ChevronRight />
                      </button>
                    ))}
                  </div>
                )}
              </article>
            ) : (
              <section>
                <h1>{name}</h1>
                <label>
                  <Search />
                  <input
                    ref={search}
                    aria-label="搜索知识"
                    placeholder={"搜索" + name + "…"}
                    value={q}
                    onChange={(e) => query(e.target.value)}
                  />
                  {q && (
                    <button title="清空" onClick={() => query("")}>
                      <X />
                    </button>
                  )}
                </label>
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
                    const Icon = [
                      Files,
                      FileText,
                      BookOpen,
                      FileImage,
                      Headphones,
                    ][kind(n)];
                    const color =
                      "c" + ((db.folders.indexOf(n.folder) + 4) % 4);
                    return (
                      <div className="line entry" key={n.id}>
                        <button className="read" onClick={() => read(n)}>
                          <b className={color}>
                            <Icon size={21} />
                          </b>
                          <span>
                            <strong>{n.title}</strong>
                            <small>
                              {n.body.split("\n")[0] || n.file?.name}
                            </small>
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
            )}
          </div>
        </main>
        {help && !focus && (
          <Assistant
            key={doc?.id || "list"}
            doc={doc?.trash ? undefined : doc}
            entries={active}
            read={read}
            close={() => assist(false)}
            manage={() => open("模型")}
            version={aiVersion}
          />
        )}
      </div>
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
                : modal === "模型"
                  ? "AI 管理中心"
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
            <div className="format">
              {!preview && (
                <>
                  <button
                    title="二级标题"
                    type="button"
                    onClick={() => insert("## ")}
                  >
                    <Heading2 />
                  </button>
                  <button
                    title="加粗"
                    type="button"
                    onClick={() => insert("**", "**")}
                  >
                    <Bold />
                  </button>
                  <button
                    title="项目列表"
                    type="button"
                    onClick={() => insert("- ")}
                  >
                    <List />
                  </button>
                  <button
                    title="引用"
                    type="button"
                    onClick={() => insert("> ")}
                  >
                    <Quote />
                  </button>
                </>
              )}
              <span className="spacer" />
              <button type="button" onClick={() => render(!preview)}>
                {preview ? "继续编辑" : "预览"}
              </button>
            </div>
            {preview ? (
              <div className="prose draft">
                <Markdown
                  skipHtml
                  components={{
                    img: () => null,
                    a: ({ children }) => <span>{children}</span>,
                  }}
                >
                  {item.body}
                </Markdown>
              </div>
            ) : (
              <textarea
                ref={editor}
                value={item.body}
                placeholder="写下你的想法，支持 Markdown…"
                onChange={(e) => pick({ ...item, body: e.target.value })}
              />
            )}
            {item.file && <small>附件 · {item.file.name}</small>}
            <button className="primary" disabled={busy}>
              保存
            </button>
          </form>
        )}
        {modal === "历史" && (
          <>
            <button onClick={() => open()}>返回当前版本</button>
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
        {modal === "模型" && (
          <Manager entries={active} changed={() => refreshAI((v) => v + 1)} />
        )}
        {modal === "存储" && (
          <>
            <p>
              已连接本机
              PostgreSQL。笔记、附件和历史版本保存在本机数据库。原型期浏览器资料保留为旧副本。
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
    root.render(
      "无法载入资料，请检查本机后端和数据库，保留浏览器数据后刷新重试。",
    ),
  );

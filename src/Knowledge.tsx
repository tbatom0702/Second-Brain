import { useState } from "react";
import {
  BookMarked,
  PanelsTopLeft,
  Cpu,
  Sprout,
  Folder,
  FolderCog,
  ChevronRight,
  Headphones,
  FileText,
  Brain,
  Briefcase,
  ChartNoAxesCombined,
  Heart,
  Layers,
  CalendarClock,
  Gem,
  Settings,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { type Entry, levels, privacyNames, parseTags } from "./data";
import "./knowledge.css";

export function Directory({
  folders,
  entries,
  expanded,
  expand,
  current,
  selected,
  manage,
  read,
  view,
  move,
}: {
  folders: string[];
  entries: Entry[];
  expanded: string[];
  expand: (f: string[]) => void;
  current?: string;
  selected?: string;
  manage: (f: string) => void;
  read: (n: Entry) => void;
  view: (i: number) => void;
  move: (id: string, dest: string) => void;
}) {
  const children = new Map<string, string[]>(),
    direct = new Map<string, Entry[]>(),
    counts = new Map<string, number>();
  const indices = new Map(folders.map((f, i) => [f, i]));
  for (const f of folders) {
    const parent = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
    const key = indices.has(parent) ? parent : "";
    const group = children.get(key) ?? [];
    group.push(f);
    children.set(key, group);
  }
  for (const n of entries) {
    const group = direct.get(n.folder) ?? [];
    group.push(n);
    direct.set(n.folder, group);
    let path = n.folder;
    while (path) {
      counts.set(path, (counts.get(path) ?? 0) + 1);
      path = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    }
  }
  function tree(root: string): React.ReactNode {
    return children.get(root)?.map((f) => {
      const index = indices.get(f)!,
        Icon = root
          ? Folder
          : (
              {
                "00": Layers,
                "01": Brain,
                "02": Briefcase,
                "03": ChartNoAxesCombined,
                "04": Cpu,
                "05": PanelsTopLeft,
                "06": BookMarked,
                "07": Heart,
                "08": Sprout,
                "09": CalendarClock,
                "10": Gem,
                "99": Settings,
              } as Record<string, typeof Folder>
            )[f.slice(0, 2)] || Folder;
      const show = expanded.includes(f);
      return (
        <div className="directory" key={f}>
          <div
            className={"row " + (f === selected ? "selected" : "")}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              move(e.dataTransfer.getData("application/brain-note"), f);
            }}
          >
            <button
              title={(show ? "折叠" : "展开") + f}
              aria-expanded={show}
              onClick={() =>
                expand(
                  show ? expanded.filter((x) => x !== f) : [...expanded, f],
                )
              }
            >
              <ChevronRight className={show ? "down" : ""} />
            </button>
            <button
              className="folderLabel"
              title={f}
              onClick={() => view(index + 4)}
            >
              <Icon className={"tone" + (index % 4)} />
              <span>{f.split("/").at(-1)}</span>
              <small>{counts.get(f) ?? 0}</small>
            </button>
            <button
              title={"管理目录 " + f}
              className="folderConfig"
              onClick={() => manage(f)}
            >
              <FolderCog />
            </button>
          </div>
          {show && (
            <div className="branch">
              {tree(f)}
              {direct.get(f)?.map((n) => (
                <button
                  key={n.id}
                  title={n.title}
                  className={current === n.id ? "selected" : ""}
                  draggable
                  onDragStart={(e) =>
                    e.dataTransfer.setData("application/brain-note", n.id)
                  }
                  onClick={() => read(n)}
                >
                  {n.file?.type.startsWith("audio/") ? (
                    <Headphones />
                  ) : (
                    <FileText />
                  )}
                  <span>{n.title}</span>
                </button>
              ))}
              {!counts.get(f) && !children.has(f) && <small>暂无笔记</small>}
            </div>
          )}
        </div>
      );
    });
  }
  return <>{tree("")}</>;
}

type Mutation = (payload: object, dest?: string) => void;
export function Routing({
  folders,
  routes,
  save,
  busy,
}: {
  folders: string[];
  routes: Record<string, string>;
  save: Mutation;
  busy: boolean;
}) {
  return (
    <form
      className="routing"
      onSubmit={(e) => {
        e.preventDefault();
        save({
          action: "routes",
          routes: Object.fromEntries(new FormData(e.currentTarget)),
        });
      }}
    >
      <small>
        仅影响之后的资料。选择收件箱可取消自动归档。复盘结果仍需本人审核。
      </small>
      {[
        "微信语音",
        "微信文字",
        "微信图片",
        "微信文件",
        "本地录音",
        "文档资料",
        "图片与截图",
        "网页收藏",
        "随手记录",
        "每日复盘",
        "每周复盘",
        "每月复盘",
        "年度复盘",
        "专项分析",
      ].map((s, i) => (
        <div key={s}>
          {i === 0 || i === 4 || i === 9 ? (
            <strong>
              {i === 0 ? "微信接收" : i === 4 ? "本机采集" : "复盘归档"}
            </strong>
          ) : null}
          <label>
            {s}
            <select name={s} defaultValue={routes[s] || ""}>
              <option value="">收件箱</option>
              {folders.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
        </div>
      ))}
      <button disabled={busy} className="primary">
        保存映射
      </button>
    </form>
  );
}
export function FolderForm({
  path,
  folders,
  busy,
  save,
}: {
  path: string;
  folders: string[];
  busy: boolean;
  save: Mutation;
}) {
  const [child, setChild] = useState(false);
  const editing = !!path && !child;
  const siblings = folders.filter(
    (f) =>
      f.split("/").slice(0, -1).join("/") ===
      path.split("/").slice(0, -1).join("/"),
  );
  return (
    <form
      key={String(child)}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const name = String(fd.get("name")).trim(),
          parent = String(fd.get("parent"));
        save(
          { action: editing ? "move" : "create", path, parent, name },
          (parent ? parent + "/" : "") + name,
        );
      }}
    >
      {path && (
        <div className="tools">
          {editing && (
            <>
              <button
                type="button"
                disabled={busy || siblings[0] === path}
                onClick={() => save({ action: "up", path }, path)}
              >
                <ArrowUp />
                上移
              </button>
              <button
                type="button"
                disabled={busy || siblings.at(-1) === path}
                onClick={() => save({ action: "down", path }, path)}
              >
                <ArrowDown />
                下移
              </button>
            </>
          )}
          <button
            type="button"
            className={!child ? "on" : ""}
            onClick={() => setChild(false)}
          >
            重命名或移动
          </button>
          <button
            type="button"
            className={child ? "on" : ""}
            onClick={() => setChild(true)}
          >
            新建子目录
          </button>
        </div>
      )}
      <input
        name="name"
        aria-label="目录名称"
        required
        pattern="[^/]+"
        maxLength={48}
        defaultValue={editing ? path.split("/").at(-1) : ""}
        placeholder="目录名称"
      />
      <select
        name="parent"
        aria-label="上级目录"
        defaultValue={child ? path : path.split("/").slice(0, -1).join("/")}
      >
        <option value="">顶层目录</option>
        {folders
          .filter((f) => !editing || (f !== path && !f.startsWith(path + "/")))
          .map((f) => (
            <option key={f}>{f}</option>
          ))}
      </select>
      {editing && (
        <small>
          重命名或移动将同步更新下级目录及笔记。受影响笔记的外发授权会撤销。
        </small>
      )}
      <div className="aiRow">
        {editing && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              confirm(
                "删除目录“" +
                  path +
                  "”？笔记将移到收件箱并撤销外发授权，对应来源改投收件箱。含子目录时无法删除。",
              ) && save({ action: "remove", path })
            }
          >
            删除目录
          </button>
        )}
        <button className="primary" disabled={busy}>
          {editing ? "保存变更" : "创建目录"}
        </button>
      </div>
    </form>
  );
}
export function BatchForm({
  ids,
  folders,
  save,
  busy,
}: {
  ids: string[];
  folders: string[];
  save: Mutation;
  busy: boolean;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget),
          dest = String(fd.get("dest"));
        save(
          {
            action: "batch",
            ids,
            relocate: dest !== "-",
            parent: dest === "-" ? "" : dest,
            tags: parseTags(String(fd.get("tags"))),
          },
          dest === "-" ? "" : dest,
        );
      }}
    >
      <small>
        已选 {ids.length} 条。修改后将保留旧版并撤销所选笔记的外发授权。
      </small>
      <select name="dest" aria-label="移动到">
        <option value="-">不移动</option>
        <option value="">移到收件箱</option>
        {folders.map((f) => (
          <option key={f}>{f}</option>
        ))}
      </select>
      <input name="tags" placeholder="追加标签，逗号分隔" />
      <button className="primary" disabled={busy}>
        应用变更
      </button>
    </form>
  );
}
export function Properties({ item }: { item: Entry }) {
  const [level, setLevel] = useState(item.level ?? 0);
  const [privacy, setPrivacy] = useState(item.privacy ?? 1);
  return (
    <details className="properties">
      <summary>
        知识属性 · L{level} / P{privacy} · 标签与来源
      </summary>
      <div className="props">
        <label>
          知识等级
          <select
            name="level"
            value={level}
            onChange={(e) => setLevel(Number(e.target.value))}
          >
            {levels.map((v, i) => (
              <option key={v} value={i}>
                L{i} · {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          隐私等级
          <select
            name="privacy"
            value={privacy}
            onChange={(e) => setPrivacy(Number(e.target.value))}
          >
            {privacyNames.map((v, i) => (
              <option key={v} value={i}>
                P{i} · {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          来源
          <input
            name="source"
            maxLength={160}
            defaultValue={item.source || (item.file ? "文件导入" : "网页笔记")}
          />
        </label>
        <label>
          标签
          <input
            name="tags"
            defaultValue={item.tags?.join("，")}
            placeholder="逗号分隔"
          />
        </label>
      </div>
      <small>
        P0、P1 默认允许局域网 Qwen，P2 需逐篇授权 Qwen，P3
        禁止。保存后重新应用目录规则。L4、L5 需要本人确认。
      </small>
    </details>
  );
}
export function Attributes({ n }: { n: Entry }) {
  return (
    <details className="attributes">
      <summary>
        L{n.level ?? 0} · {levels[n.level ?? 0]}　P{n.privacy ?? 1} ·{" "}
        {privacyNames[n.privacy ?? 1]}　{n.tags?.map((t) => "#" + t).join(" ")}
      </summary>
      <small>
        来源　{n.source || (n.file ? "文件导入" : "网页笔记")}
        <br />
        状态　
        {n.trash
          ? "回收站"
          : (n.level ?? 0) >= 4
            ? "已确认归档"
            : n.level === 3
              ? "待审核"
              : "待提炼"}
        <br />
        创建　{new Date(n.created ?? n.at).toLocaleString("zh-CN")}
        <br />
        编号　{n.id}
      </small>
    </details>
  );
}

from psycopg.types.json import Jsonb

TECH = "04 · AI 与技术"
STUDY = "06 · 学习与成长"
LEARNING = "04 · 学习与技术"
AI = LEARNING+"/AI 与人工智能"
DEV = LEARNING+"/技术研发"
REVIEW = "09 · AI 复盘中心"
SYSTEM = "99 · 系统管理"
BRANCHES = {AI: ("AI 模型","AI 智能体","自动化工作流"), DEV: ("软件开发","技术研究")}
TREE = {
    "00 · 原始资料库": "微信语音 微信文字 本地录音 文档资料 网页收藏 图片与截图 随手记录",
    "01 · 个人认知": "思维模型 认知升级 价值观 人生思考 决策原则",
    "02 · 商业经营": "商业模式 企业战略 经营管理 市场营销 团队管理 商业案例",
    "03 · 投资与财富": "投资研究 财务管理 风险管理 投资复盘",
    LEARNING: "阅读笔记 课程学习 技能提升 行业研究",
    "05 · 内容与个人IP": "内容选题 创作素材 数字人 抖音运营 爆款案例 内容复盘",
    "07 · 生活与健康": "健康管理 家庭生活 人际关系 兴趣爱好",
    "08 · 项目管理": "进行中项目 项目决策 项目复盘 已完成项目",
    REVIEW: "每日复盘 每周复盘 每月复盘 年度复盘 专项分析",
    "10 · 核心知识资产": "核心认知 方法论 决策依据 成功经验 失败教训 个人决策原则",
    SYSTEM: "第二大脑建设 知识分类规范 AI提示词 系统配置说明",
}
ROOTS = list(TREE)
FOLDERS = []
for root, children in TREE.items():
    FOLDERS.append(root)
    if root==LEARNING:
        for branch, leaves in BRANCHES.items():
            FOLDERS.append(branch)
            FOLDERS.extend(branch+"/"+leaf for leaf in leaves)
    FOLDERS.extend(root+"/"+child.replace("AI","AI ") for child in children.split())

RAW = ROOTS[0]+"/"
ROUTES = {s:RAW+s for s in TREE[ROOTS[0]].split()}
ROUTES.update({"微信图片":RAW+"图片与截图","微信文件":RAW+"文档资料"})
ROUTES.update({s:REVIEW+"/"+s for s in TREE[REVIEW].split()})
OLD = {"第二大脑":SYSTEM+"/第二大脑建设","内容创作":ROOTS[5],
       "AI 与技术":AI,"个人成长":LEARNING}
SEEDS = {
    ("第二大脑","知识分级与归档规则"): SYSTEM+"/知识分类规范",
    ("内容创作","小青视频开场实验"): ROOTS[5]+"/内容复盘",
    ("AI 与技术","商用 AI 接入与隐私边界"): AI+"/AI 模型",
    ("AI 与技术","微信语音采集验证清单"): AI+"/自动化工作流",
    ("个人成长","每周复盘的七个问题"): REVIEW+"/每周复盘",
    ("个人成长","决策记录模板"): ROOTS[1]+"/决策原则",
}


def legacy(path):
    top, sep, rest = path.partition("/")
    return OLD.get(top,top)+sep+rest


def ordered(folders):
    groups = {}
    for f in folders:
        groups.setdefault(f.rpartition("/")[0],[]).append(f)
    def visit(parent):
        for f in groups.get(parent,[]):
            yield f
            yield from visit(f)
    return list(dict.fromkeys([*visit(""),*folders]))


def merge_learning(db, folders, routes):
    policies = dict(db.execute("SELECT folder,mode FROM ai_folder_policy").fetchall())
    roots = [root for root in (TECH,STUDY) if root in folders]
    if not roots:
        db.execute("UPDATE library SET catalog_version=511")
        return
    if LEARNING in folders:
        raise ValueError("学习与技术目录已存在，无法安全合并")
    base = policies.get(roots[0],"auto")
    paths = [p for p in FOLDERS if p.partition("/")[0]==LEARNING]
    mapping, rules = {}, {}
    if roots[0] in policies:
        rules[LEARNING] = base
    # 两个旧根的规则不同时，原本直接存放在根下的资料保留独立权限边界。
    for path in folders:
        root, sep, rest = path.partition("/")
        if root not in roots:
            continue
        mode = policies.get(root,"auto")
        dest = LEARNING
        if sep:
            if root==TECH:
                dest = next((b for b,v in BRANCHES.items() if rest.partition("/")[0] in v),LEARNING)
            dest += "/"+rest
        elif mode!=base and (path in routes.values() or db.execute(
                "SELECT 1 FROM notes WHERE data->>'folder'=%s LIMIT 1",(path,)).fetchone()):
            dest += "/"+root.split(" · ")[1]
        elif mode!=base:
            mapping[path]=LEARNING
            continue
        if dest!=LEARNING and dest in mapping.values():
            raise ValueError("合并目录路径冲突："+dest)
        mapping[path]=dest
        if dest not in paths:
            paths.append(dest)
        if path in policies or (mode!=base and "/" not in rest):
            rules[dest]=policies.get(path,mode)
    remaining=[p for p in folders if p not in mapping]
    pos=min(folders.index(root) for root in roots)
    remaining[pos:pos]=ordered(paths)
    access=set(db.execute("SELECT * FROM ai_access").fetchall())
    for old,new in mapping.items():
        db.execute("""UPDATE notes SET data=jsonb_set(data,'{folder}',to_jsonb(%s::text))
                    WHERE data->>'folder'=%s""",(new,old))
        if old in policies:
            db.execute("DELETE FROM ai_folder_policy WHERE folder=%s",(old,))
    for path,mode in rules.items():
        db.execute("INSERT INTO ai_folder_policy VALUES (%s,%s)",(path,mode))
    if access!=set(db.execute("SELECT * FROM ai_access").fetchall()):
        raise ValueError("目录合并导致模型权限变化，已中止")
    routes={k:mapping.get(v,v) for k,v in routes.items()}
    db.execute("""UPDATE library SET folders=%s,routes=%s,revision=revision+1,catalog_version=511""",
               (remaining,Jsonb(routes)))


def migrate(db):
    # 空库直接安装目录，已有库只迁移一次，后续按用户自定义路径维护。
    db.execute("INSERT INTO library(id,revision,folders) VALUES(1,0,'{}') ON CONFLICT DO NOTHING")
    folders,routes,version=db.execute("SELECT folders,routes,catalog_version FROM library FOR UPDATE").fetchone()
    if version>=511:
        return
    if routes is not None:
        return merge_learning(db,folders,routes)
    paths=ordered(FOLDERS+[legacy(f) for f in folders])
    for (n,) in db.execute("SELECT data FROM notes").fetchall():
        old=n["folder"]
        new=SEEDS.get((old,n["title"]),legacy(old))
        if not old and n.get("source") in ("微信语音","微信文字","本机上传"):
            new=ROUTES["本地录音" if n["source"]=="本机上传" else n["source"]]
        if new==old:
            continue
        if new not in paths:
            raise ValueError("迁移目标不存在")
        db.execute("INSERT INTO versions(note_id,data,attachment) SELECT id,data,attachment FROM notes WHERE id=%s",(n["id"],))
        db.execute("UPDATE notes SET data=%s WHERE id=%s",(Jsonb(dict(n,folder=new)),n["id"]))
        db.execute("DELETE FROM ai_allowed WHERE note_id=%s",(n["id"],))
    db.execute("UPDATE library SET folders=%s,routes=%s,revision=revision+1,catalog_version=511",(paths,Jsonb(ROUTES)))

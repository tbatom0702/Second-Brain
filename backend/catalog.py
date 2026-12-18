from psycopg.types.json import Jsonb

TREE = {
    "00 · 原始资料库": "微信语音 微信文字 本地录音 文档资料 网页收藏 图片与截图 随手记录",
    "01 · 个人认知": "思维模型 认知升级 价值观 人生思考 决策原则",
    "02 · 商业经营": "商业模式 企业战略 经营管理 市场营销 团队管理 商业案例",
    "03 · 投资与财富": "投资研究 财务管理 风险管理 投资复盘",
    "04 · AI 与技术": "AI模型 AI智能体 自动化工作流 软件开发 技术研究",
    "05 · 内容与个人IP": "内容选题 创作素材 数字人 抖音运营 爆款案例 内容复盘",
    "06 · 学习与成长": "阅读笔记 课程学习 技能提升 行业研究",
    "07 · 生活与健康": "健康管理 家庭生活 人际关系 兴趣爱好",
    "08 · 项目管理": "进行中项目 项目决策 项目复盘 已完成项目",
    "09 · AI 复盘中心": "每日复盘 每周复盘 每月复盘 年度复盘 专项分析",
    "10 · 核心知识资产": "核心认知 方法论 决策依据 成功经验 失败教训 个人决策原则",
    "99 · 系统管理": "第二大脑建设 知识分类规范 AI提示词 系统配置说明",
}
ROOTS = list(TREE)
FOLDERS = []
for root, children in TREE.items():
    FOLDERS.append(root)
    FOLDERS.extend(root+"/"+child.replace("AI","AI ") for child in children.split())

RAW = ROOTS[0]+"/"
ROUTES = {s:RAW+s for s in TREE[ROOTS[0]].split()}
ROUTES.update({"微信图片":RAW+"图片与截图","微信文件":RAW+"文档资料"})
ROUTES.update({s:ROOTS[9]+"/"+s for s in TREE[ROOTS[9]].split()})
OLD = {"第二大脑":ROOTS[11]+"/第二大脑建设","内容创作":ROOTS[5],
       "AI 与技术":ROOTS[4],"个人成长":ROOTS[6]}
SEEDS = {
    ("第二大脑","知识分级与归档规则"): ROOTS[11]+"/知识分类规范",
    ("内容创作","小青视频开场实验"): ROOTS[5]+"/内容复盘",
    ("AI 与技术","商用 AI 接入与隐私边界"): ROOTS[4]+"/AI 模型",
    ("AI 与技术","微信语音采集验证清单"): ROOTS[4]+"/自动化工作流",
    ("个人成长","每周复盘的七个问题"): ROOTS[9]+"/每周复盘",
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


def migrate(db):
    # 空库直接安装目录，已有库只迁移一次，后续按用户自定义路径维护。
    db.execute("INSERT INTO library(id,revision,folders) VALUES(1,0,'{}') ON CONFLICT DO NOTHING")
    folders,routes=db.execute("SELECT folders,routes FROM library FOR UPDATE").fetchone()
    if routes is not None:
        return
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
    db.execute("UPDATE library SET folders=%s,routes=%s,revision=revision+1",(paths,Jsonb(ROUTES)))

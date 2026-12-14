/**
 * One box in, sorted drafts out. Reads a short description of today's conversation or
 * event and sorts what it names into Rehearsal's categories: people, projects and
 * organisations, links between them, what someone did, and decisions to compare.
 *
 * Runs in the browser with rules only, so nothing leaves the machine and nothing calls a
 * model. It guesses; every guess is shown for review, and what it cannot tell becomes a
 * question for the person instead of an invented answer. Text is data: nothing in it is
 * followed as an instruction.
 */

export type Known = { id: string; name: string; kind: string };

export type ThingKind = "work/project" | "yours/organization" | "people/team" | "";

export type PersonDraft = {
  key: string;
  name: string;
  /** The confirmed entity this name matches, if any. */
  known?: string;
  /** Sentences that mention them, verbatim. */
  said: string[];
  /** When it happened ("when I asked for the draft"). */
  situation: string;
  /** What they did or said ("promised the draft by Friday"). */
  did: string;
  /** An email or handle that identifies them. */
  handle: string;
};

export type ThingDraft = {
  key: string;
  name: string;
  known?: string;
  kind: ThingKind;
  said: string[];
  /** What can happen to it. */
  event: string;
  /** What it depends on. */
  dependency: string;
  /** What you want to predict about it. */
  prediction: string;
};

export type LinkDraft = {
  key: string;
  from: string;
  to: string;
  label: string;
  direction: "up" | "down";
  strength: "weak" | "medium" | "strong";
};

export type DecisionDraft = { key: string; text: string; about: string };

/** A name the rules found but could not place. */
export type UnsureDraft = { key: string; name: string; said: string[]; as: "" | "person" | ThingKind | "skip" };

export type Extracted = {
  people: PersonDraft[];
  things: ThingDraft[];
  links: LinkDraft[];
  decisions: DecisionDraft[];
  unsure: UnsureDraft[];
};

const CJK = "\\u4e00-\\u9fa5";
const NAME_ZH = `[${CJK}]{2,3}`;
const NAME_EN = "[A-Z][a-z]+(?:\\s[A-Z][a-z]+)?";
const NAME = `(?:${NAME_EN}|${NAME_ZH})`;

/** Words the name rules catch but that never name someone. */
const NOT_A_NAME = new Set(
  (
    "我们 你们 他们 她们 它们 大家 自己 对方 别人 有人 今天 明天 昨天 后天 上午 下午 晚上 早上 中午 这个 那个 这次 那次 " +
    "一起 然后 后来 但是 不过 因为 所以 如果 还是 是否 我 你 他 她 它 我说 他说 她说 会议 项目 公司 团队 部门 客户 产品 系统 " +
    "什么 怎么 为什么 已经 可能 应该 需要 下周 本周 这周 周末 月底 刚才 刚刚 一直 一下 没有 时候 之前 之后 最后 首先 其实 " +
    "I We You He She They It The A An This That Today Tomorrow Yesterday Monday Tuesday Wednesday Thursday Friday Saturday Sunday " +
    "January February March April May June July August September October November December Should Then But And So If Also Maybe " +
    "My Our Their His Her Project Team Company Meeting Hi Hello OK Yes No"
  ).split(/\s+/),
);

/** Verbs that follow a person's name: "Maya 答应", "Dan said". */
const PERSON_AFTER_ZH = "说|答应|同意|拒绝|表示|提到|觉得|认为|希望|要求|问我|问了|回复|回了|承诺|建议|让我|告诉我|没回|还没|会在|打算|准备|发来|发了|推迟|确认|决定|负责|反馈|抱怨|担心|想要|想让";
const PERSON_AFTER_EN = "said|says|agreed|promised|asked|told|wants|wanted|will|would|declined|refused|replied|thinks|thought|suggested|mentioned|confirmed|decided|hasn't|has not|didn't|did not|is going to";
/** Words in front of a person's name: "和 Maya 聊", "跟小王开会", "with Dan". */
const PERSON_BEFORE_ZH = "和|跟|与|同|给|找|问|请|让|约|叫|告诉|通知|提醒|联系|见了|见到|碰到|帮";
const PERSON_BEFORE_EN = "with|to|asked|told|met|called|emailed|messaged|from";
const TITLES = "老师|总|经理|主管|老板|同学|哥|姐|姨|叔|博士|教授";

const THING_SUFFIX: [RegExp, ThingKind][] = [
  [/项目|产品|系统|计划|方案|报告|论文|版本|功能|app|App/, "work/project"],
  [/公司|客户|集团|银行|学校|大学|医院|工作室/, "yours/organization"],
  [/团队|部门|小组|组/, "people/team"],
];
const THING_WORDS = "项目|产品|系统|计划|方案|报告|论文|版本|功能|公司|客户|集团|银行|学校|大学|医院|工作室|团队|部门|小组";

const DECISION = /要不要|该不该|是不是该|是否|决定|还是|纠结|犹豫|考虑要|拿不准|不确定要|should I|should we|whether|decide|or not|not sure if/i;
const DATE = /(今天|明天|后天|下周[一二三四五六日天]?|本周[一二三四五六日天]?|这周[一二三四五六日天]?|周[一二三四五六日天]|星期[一二三四五六日天]|月底|月初|年底|\d+月\d+[日号]|\d+号|today|tomorrow|next week|by (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|end of (?:the )?(?:week|month))/i;
const PROGRESS = /截止|deadline|上线|发布|交付|交稿|提交|完成|延期|推迟|ship|launch|release|due|deliver|slip/i;
const LINK_VERB: [RegExp, string][] = [
  [/负责|主导|牵头|lead|owns?/i, "负责"],
  [/审|review/i, "审核"],
  [/投资|出钱|付款|fund|pay/i, "出资"],
  [/反对|阻止|卡住|block/i, "阻碍"],
  [/帮|支持|support|help/i, "支持"],
];

let counter = 0;
const id = (p: string) => `${p}${++counter}`;

export function sentences(text: string): string[] {
  return text
    .replace(/\r/g, "")
    .split(/(?<=[。！？!?；;\n])|(?<=[.])\s+/)
    .map((s) => s.replace(/^[\s,，、]+|[\s]+$/g, ""))
    .filter((s) => s.length > 1);
}

function clean(name: string): string {
  return name.trim().replace(/^[的个把被对]+/, "");
}

/** Whether `s` mentions `name` as a whole word (for Latin names) or anywhere (for CJK). */
function mentions(s: string, name: string): boolean {
  if (/^[A-Za-z]/.test(name)) return new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(s);
  return s.includes(name);
}

/** The words of `s` from `name` on, minus the name: "Maya答应周五前给初稿" → "答应周五前给初稿". */
function after(s: string, name: string): string {
  const i = s.indexOf(name);
  if (i < 0) return "";
  return s
    .slice(i + name.length)
    .replace(/^[\s，,:：]+/, "")
    .replace(/[。！？!?；;.]+$/, "")
    .trim();
}

/** What comes before the name, if it reads like a situation: "我请她看初稿时，Maya …". */
function before(s: string, name: string): string {
  const i = s.indexOf(name);
  if (i <= 0) return "";
  const head = s.slice(0, i).replace(/[\s，,:：、]+$/, "").trim();
  const clause = head.split(/[，,；;]/).pop()!.trim();
  // A lone connective ("今天", "和", "then") is not a situation.
  if (clause.length < 4 || NOT_A_NAME.has(clause)) return "";
  if (/^(?:今天|昨天|刚才|上午|下午|晚上|然后|后来)?(?:我)?(?:和|跟|与|同|with)$/i.test(clause)) return "";
  return clause;
}

function thingKind(word: string): ThingKind {
  for (const [re, kind] of THING_SUFFIX) if (re.test(word)) return kind;
  return "";
}

export function extract(text: string, known: Known[] = []): Extracted {
  counter = 0;
  const lines = sentences(text);
  const people = new Map<string, PersonDraft>();
  const things = new Map<string, ThingDraft>();
  const unsure = new Map<string, UnsureDraft>();
  const isPerson = (k: Known) => k.kind === "people/person";

  const addPerson = (name: string, k?: Known) => {
    name = clean(name);
    if (!name || NOT_A_NAME.has(name) || things.has(name)) return;
    if (!people.has(name))
      people.set(name, { key: id("p"), name, known: k?.id, said: [], situation: "", did: "", handle: "" });
    unsure.delete(name);
  };
  const addThing = (name: string, kind: ThingKind, k?: Known) => {
    name = clean(name);
    if (!name || NOT_A_NAME.has(name) || people.has(name)) return;
    if (!things.has(name))
      things.set(name, { key: id("t"), name, known: k?.id, kind, said: [], event: "", dependency: "", prediction: "" });
    unsure.delete(name);
  };
  const addUnsure = (name: string) => {
    name = clean(name);
    if (!name || NOT_A_NAME.has(name) || people.has(name) || things.has(name) || unsure.has(name)) return;
    unsure.set(name, { key: id("u"), name, said: [], as: "" });
  };

  // 1. Names already in the world win over any guess.
  for (const k of known) {
    if (!k.name || k.name.length < 2 || !mentions(text, k.name)) continue;
    if (isPerson(k)) addPerson(k.name, k);
    else addThing(k.name, (["work/project", "people/team"].includes(k.kind) ? k.kind : "yours/organization") as ThingKind, k);
  }

  for (const s of lines) {
    // 2. Projects and organisations: "Atlas 项目", "the Atlas project", 《报告》.
    for (const m of s.matchAll(new RegExp(`([A-Z][\\w-]*(?:\\s[A-Z][\\w-]*)?)\\s*(${THING_WORDS})`, "g")))
      addThing(m[1] + (thingKind(m[2]) === "work/project" ? "" : m[2]), thingKind(m[2]));
    for (const m of s.matchAll(new RegExp(`(?:^|[的个做在把这那和跟与给、，,。\\s])([${CJK}]{2,4}?)(${THING_WORDS})`, "g")))
      if (!NOT_A_NAME.has(m[1])) addThing(m[1] + m[2], thingKind(m[2]));
    for (const m of s.matchAll(/\b(?:the\s+)?([A-Z][\w-]+)\s+(project|launch|release|team|company|client)\b/g))
      addThing(m[1], m[2] === "team" ? "people/team" : m[2] === "company" || m[2] === "client" ? "yours/organization" : "work/project");
    for (const m of s.matchAll(/\bproject\s+([A-Z][\w-]+)/g)) addThing(m[1], "work/project");
    for (const m of s.matchAll(/[《「“"]([^》」”"]{2,20})[》」”"]/g)) addUnsure(m[1]);

    // 3. People: a name next to a verb of speech or promise, or after "和/with".
    for (const m of s.matchAll(new RegExp(`(?:${PERSON_BEFORE_ZH})\\s?(${NAME_EN}|[${CJK}]{2,3}?)(?=\\s?(?:${PERSON_AFTER_ZH}|聊|谈|开会|讨论|吃饭|见面|通话|打电话|商量|沟通|对接|一起|的|，|。|、|,|\\.|$))`, "g")))
      addPerson(m[1]);
    for (const m of s.matchAll(new RegExp(`(?:^|[，。！？、,\\s]|今天|昨天|上午|下午|晚上|然后|后来|但是|不过|因为|所以|结果)(${NAME})\\s?(?=${PERSON_AFTER_ZH})`, "g")))
      addPerson(m[1]);
    for (const m of s.matchAll(new RegExp(`([${CJK}]{1,2}(?:${TITLES}))`, "g")))
      if (!/^(?:我|你|他|她|的)/.test(m[1])) addPerson(m[1]);
    for (const m of s.matchAll(new RegExp(`\\b(${NAME_EN})\\s(?:${PERSON_AFTER_EN})\\b`, "g"))) addPerson(m[1]);
    for (const m of s.matchAll(new RegExp(`\\b(?:${PERSON_BEFORE_EN})\\s(${NAME_EN})\\b`, "g")))
      if (!NOT_A_NAME.has(m[1].split(" ")[0])) addPerson(m[1]);
    // Any other capitalised word mid-sentence is a name we cannot place.
    for (const m of s.matchAll(/(?<=[^\s.!?。！？]\s|[一-龥])([A-Z][a-z]{2,})\b/g))
      if (!NOT_A_NAME.has(m[1])) addUnsure(m[1]);
  }

  // A name caught as both a project part and a person ("Atlas" in "Atlas项目"): keep the thing.
  for (const t of things.values()) for (const p of [...people.keys()]) if (t.name.startsWith(p) && t.name !== p) people.delete(p);
  for (const name of [...unsure.keys()])
    if ([...people.keys(), ...things.keys()].some((n) => n.includes(name) || name.includes(n))) unsure.delete(name);

  // 4. What each person did, and when.
  for (const p of people.values()) {
    p.said = lines.filter((s) => mentions(s, p.name));
    for (const s of p.said) {
      const rest = after(s, p.name);
      if (!p.did && rest.length >= 2 && new RegExp(`^(?:${PERSON_AFTER_ZH}|${PERSON_AFTER_EN})`, "i").test(rest)) {
        p.did = rest;
        p.situation = before(s, p.name);
      }
    }
  }
  for (const u of unsure.values()) u.said = lines.filter((s) => mentions(s, u.name));

  // 5. Projects: what can happen, what it depends on, what to predict.
  const peopleList = [...people.values()];
  for (const t of things.values()) {
    t.said = lines.filter((s) => mentions(s, t.name));
    const dated = t.said.find((s) => PROGRESS.test(s)) ?? t.said.find((s) => DATE.test(s) && !/^(?:今天|昨天|today|yesterday)$/i.test(s.match(DATE)![0]));
    if (dated) {
      const date = dated.match(DATE)?.[0];
      const word = dated.match(PROGRESS)?.[0];
      t.event = word ? (/延期|推迟|slip/i.test(word) ? "延期" : `${word}${date ? `（${date}）` : ""}`) : "";
      if (date) t.prediction = `能否在${date}前${word && !/延期|推迟|slip/i.test(word) ? word : "完成"}？`;
    }
    const who = peopleList.filter((p) => t.said.some((s) => mentions(s, p.name)));
    if (who.length) t.dependency = who.map((p) => p.name).join("、");
  }

  // 6. Links: a person and a project in one sentence.
  const links: LinkDraft[] = [];
  for (const p of peopleList)
    for (const t of things.values()) {
      const s = lines.find((s) => mentions(s, p.name) && mentions(s, t.name));
      if (!s) continue;
      const verb = LINK_VERB.find(([re]) => re.test(s));
      links.push({ key: id("l"), from: p.key, to: t.key, label: verb?.[1] ?? "参与", direction: verb?.[1] === "阻碍" ? "down" : "up", strength: "medium" });
    }

  // 7. Decisions: a sentence that weighs a choice.
  const subjects = [...peopleList, ...things.values()];
  const decisions: DecisionDraft[] = lines
    .filter((s) => DECISION.test(s))
    .map((s) => ({
      key: id("d"),
      text: s.replace(/[。.]+$/, ""),
      about: subjects.find((x) => mentions(s, x.name))?.key ?? (subjects.length === 1 ? subjects[0].key : ""),
    }));

  return { people: peopleList, things: [...things.values()], links, decisions, unsure: [...unsure.values()] };
}

/** One question the person answers in the pop-up. */
export type Gap = {
  item: string;
  field: string;
  label: string;
  hint?: string;
  /** Leave empty and use this instead. */
  fallback?: string;
  choices?: { value: string; label: string }[];
};

export const KIND_CHOICES = [
  { value: "work/project", label: "项目 / 任务" },
  { value: "yours/organization", label: "公司 / 组织" },
  { value: "people/team", label: "团队" },
];

/** What the rules could not tell. Known entities ask nothing about themselves. */
export function gaps(x: Extracted): Gap[] {
  const out: Gap[] = [];
  for (const u of x.unsure)
    if (!u.as)
      out.push({
        item: u.key,
        field: "as",
        label: `「${u.name}」是什么？`,
        choices: [{ value: "person", label: "一个人" }, ...KIND_CHOICES, { value: "skip", label: "忽略" }],
      });
  for (const p of x.people) {
    if (!p.did) out.push({ item: p.key, field: "did", label: `${p.name} 做了或说了什么？`, hint: "例如：答应周五前把初稿发给我" });
    if (!p.situation) out.push({ item: p.key, field: "situation", label: `这是在什么情况下发生的？（${p.name}）`, hint: "例如：我请她审稿时" });
    if (!p.known && !p.handle)
      out.push({ item: p.key, field: "handle", label: `怎么认出 ${p.name}？邮箱、微信号或常用名`, hint: "用于把以后的消息对上这个人", fallback: p.name });
  }
  for (const t of x.things) {
    if (t.known) continue;
    if (!t.kind) out.push({ item: t.key, field: "kind", label: `「${t.name}」是哪一类？`, choices: KIND_CHOICES });
    if (!t.event) out.push({ item: t.key, field: "event", label: `${t.name} 接下来可能发生什么？`, hint: "例如：按时上线，或者延期" });
    if (!t.prediction) out.push({ item: t.key, field: "prediction", label: `关于 ${t.name}，你最想预测什么？`, hint: "例如：能否在月底前上线？" });
    if (!t.dependency) out.push({ item: t.key, field: "dependency", label: `${t.name} 取决于什么或谁？`, hint: "例如：Maya 的审稿" });
  }
  const subjects = [...x.people, ...x.things];
  for (const d of x.decisions)
    if (!d.about && subjects.length)
      out.push({
        item: d.key,
        field: "about",
        label: `这个决定是关于谁或什么的？「${d.text}」`,
        choices: subjects.map((s) => ({ value: s.key, label: s.name })),
      });
  return out;
}

/** Fill a gap's answer into its item. An unsure name placed by the answer moves to its list. */
export function answer(x: Extracted, g: Gap, value: string): Extracted {
  const next: Extracted = {
    people: x.people.map((p) => ({ ...p })),
    things: x.things.map((t) => ({ ...t })),
    links: [...x.links],
    decisions: x.decisions.map((d) => ({ ...d })),
    unsure: x.unsure.map((u) => ({ ...u })),
  };
  const all: Record<string, unknown>[] = [...next.people, ...next.things, ...next.decisions, ...next.unsure];
  const item = all.find((i) => i.key === g.item);
  if (item) item[g.field] = value;
  return next;
}

/** Move answered unsure names into people or things. */
export function place(x: Extracted): Extracted {
  const people = [...x.people];
  const things = [...x.things];
  for (const u of x.unsure) {
    if (u.as === "person") people.push({ key: u.key, name: u.name, said: u.said, situation: "", did: "", handle: "" });
    else if (u.as && u.as !== "skip") things.push({ key: u.key, name: u.name, kind: u.as, said: u.said, event: "", dependency: "", prediction: "" });
  }
  return { ...x, people, things, unsure: x.unsure.filter((u) => !u.as) };
}

import { useEffect, useRef, useState } from "react";
import { Link } from "../app/Link";
import "./capture.css";
import {
  KIND_CHOICES,
  answer,
  extract,
  gaps,
  place,
  type Extracted,
  type Gap,
  type Known,
  type ThingKind,
} from "./extract";

/** Where every confirmed answer says it came from. */
const EVIDENCE = "我在 Today 里写下的描述";

const EXAMPLE =
  "今天下午和Maya开会，聊了Atlas项目的进度。我请她看初稿时，Maya答应周五前把审稿意见发给我。小王说Atlas项目可能要延期到下周三。我在纠结要不要让Maya先看第二节。";

type Saved = { label: string; href?: string; ok: boolean; why?: string };

async function call<T = Record<string, unknown>>(path: string, body: unknown): Promise<T> {
  const r = await fetch(path, {
    method: "POST",
    cache: "no-store",
    headers: { accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const reply = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(reply.error || `请求没有完成（${r.status}）`);
  return reply as T;
}

const line = (s: string, max = 300) => s.replace(/\s+/g, " ").trim().slice(0, max);
const kindLabel = (k: ThingKind | string) => KIND_CHOICES.find((c) => c.value === k)?.label ?? "未分类";

/** Save what the person kept: drafts for review, or confirmed, with links and decisions. */
async function save(x: Extracted, confirm: boolean): Promise<Saved[]> {
  const out: Saved[] = [];
  const entity = new Map<string, string>();
  const step = async (label: string, run: () => Promise<string | undefined | void>, href?: string) => {
    try {
      const id = await run();
      out.push({ label, ok: true, href: typeof id === "string" && href ? href + encodeURIComponent(id) : href });
    } catch (e) {
      out.push({ label, ok: false, why: e instanceof Error ? e.message : String(e) });
    }
  };
  const draft = async (input: Record<string, unknown>) => {
    const d = await call<{ id: string }>("/intake", { action: "draft", input: { from: "", to: "", ...input } });
    if (!confirm) return undefined;
    const c = await call<{ entity?: string }>("/intake", { action: "confirm", id: d.id });
    return c.entity;
  };

  for (const p of x.people) {
    if (p.known) {
      entity.set(p.key, p.known);
      if (p.did)
        await step(`${p.name} · 记下：${p.situation} → ${p.did}`, () =>
          call("/intake", { action: "observe", entity: p.known, when: line(p.situation), then: line(p.did) }).then(() => p.known),
          "/world/person/");
      continue;
    }
    await step(`${confirm ? "新人物" : "人物草稿"} · ${p.name}`, async () => {
      const id = await draft({
        mode: "person",
        name: p.name,
        kind: "person",
        sentence: line(p.said[0] ?? `${p.name}${p.did}`),
        answers: [line(p.said.join(" "), 4000), line(p.situation), line(p.did), line(p.handle || p.name), EVIDENCE],
      });
      if (id) entity.set(p.key, id);
      return id;
    }, confirm ? "/world/person/" : "/world");
  }
  for (const t of x.things) {
    if (t.known) {
      entity.set(t.key, t.known);
      continue;
    }
    await step(`${confirm ? "新" : ""}${kindLabel(t.kind)}${confirm ? "" : "草稿"} · ${t.name}`, async () => {
      const id = await draft({
        mode: "thing",
        name: t.name,
        kind: t.kind,
        sentence: line(t.said[0] ?? t.name),
        answers: [line(t.event), line(t.dependency), line(t.prediction), EVIDENCE],
      });
      if (id) entity.set(t.key, id);
      return id;
    }, confirm ? `/world/${(t.kind || "x").split("/")[1]}/` : "/world");
  }
  const name = (k: string) => [...x.people, ...x.things].find((i) => i.key === k)?.name ?? "";
  for (const l of x.links) {
    const from = entity.get(l.from);
    const to = entity.get(l.to);
    if (!from || !to) continue;
    await step(`关系 · ${name(l.from)} ${l.label} ${name(l.to)}`, () =>
      draft({ mode: "link", name: l.label, kind: "", sentence: `${name(l.from)} ${l.label} ${name(l.to)}`, from, to, answers: [l.direction, l.strength] }),
    );
  }
  for (const d of x.decisions) {
    const about = entity.get(d.about);
    if (!confirm && !about) continue;
    await step(`待决定 · ${d.text}`, async () => {
      const r = await call<{ described?: string }>("/recommend", { wait_ms: 0, text: line(d.text, 1000), about });
      return r.described;
    }, "/s/");
  }
  return out;
}

/** The pop-up: one question for each thing the rules could not tell. */
function Ask({ x, asks, onDone, onCancel }: { x: Extracted; asks: Gap[]; onDone: (x: Extracted) => void; onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [dropped, drop] = useState<string[]>([]);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const groups = asks.reduce<Record<string, Gap[]>>((g, a) => ((g[a.item] ??= []).push(a), g), {});
  const title = (item: string) =>
    [...x.people, ...x.things, ...x.unsure].find((i) => i.key === item)?.name ??
    (x.decisions.some((d) => d.key === item) ? "待决定的事" : "");
  return (
    <dialog ref={dialog} className="capture-ask" aria-labelledby="capture-ask-h" onCancel={(e) => (e.preventDefault(), onCancel())}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          let next = x;
          for (const a of asks) {
            if (dropped.includes(a.item)) continue;
            const v = String(form.get(a.item + ":" + a.field) ?? "").trim();
            next = answer(next, a, v || a.fallback || "");
          }
          next = {
            ...next,
            people: next.people.filter((p) => !dropped.includes(p.key)),
            things: next.things.filter((t) => !dropped.includes(t.key)),
            decisions: next.decisions.filter((d) => !dropped.includes(d.key)),
            unsure: next.unsure.map((u) => (dropped.includes(u.key) ? { ...u, as: "skip" as const } : u)),
          };
          dialog.current?.close();
          onDone(next);
        }}
      >
        <h2 id="capture-ask-h">还差几个信息</h2>
        <p className="src">我从你的描述里没能确定下面这些。填好后就能保存；不相关的可以点“不要这项”。</p>
        <div className="capture-ask-body">
          {Object.entries(groups).map(([item, list]) => (
            <fieldset key={item} disabled={dropped.includes(item)} data-dropped={dropped.includes(item) || undefined}>
              <legend>
                <b>{title(item)}</b>
                <button type="button" className="btn btn-s" onClick={() => drop((d) => (d.includes(item) ? d.filter((i) => i !== item) : [...d, item]))}>
                  {dropped.includes(item) ? "恢复" : "不要这项"}
                </button>
              </legend>
              {list.map((a) => (
                <label key={a.field}>
                  {a.label}
                  {a.choices ? (
                    <select name={item + ":" + a.field} required defaultValue="">
                      <option value="" disabled>
                        请选择
                      </option>
                      {a.choices.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input name={item + ":" + a.field} required={!a.fallback} placeholder={a.fallback ? `留空就用“${a.fallback}”` : a.hint} />
                  )}
                  {a.hint && a.fallback && <small>{a.hint}</small>}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        <div className="actions">
          <button className="btn btn-p">继续</button>
          <button type="button" className="btn" onClick={() => (dialog.current?.close(), onCancel())}>
            返回修改描述
          </button>
        </div>
      </form>
    </dialog>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label>
      <span>{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** The sorted result, one column per category, every field editable. */
function Review({ x, set }: { x: Extracted; set: (x: Extracted) => void }) {
  const edit = <K extends "people" | "things" | "links" | "decisions">(list: K, key: string, patch: Partial<Extracted[K][number]>) =>
    set({ ...x, [list]: (x[list] as { key: string }[]).map((i) => (i.key === key ? { ...i, ...patch } : i)) });
  const remove = (key: string) =>
    set({
      people: x.people.filter((i) => i.key !== key),
      things: x.things.filter((i) => i.key !== key),
      links: x.links.filter((i) => i.key !== key && i.from !== key && i.to !== key),
      decisions: x.decisions.filter((i) => i.key !== key),
      unsure: x.unsure,
    });
  const name = (k: string) => [...x.people, ...x.things].find((i) => i.key === k)?.name ?? "";
  const Remove = ({ k }: { k: string }) => (
    <button type="button" className="capture-x" aria-label="去掉" title="去掉" onClick={() => remove(k)}>
      ×
    </button>
  );
  return (
    <div className="capture-cols">
      <section>
        <h3>人物 <small>{x.people.length}</small></h3>
        {!x.people.length && <p className="src">没有找到人。</p>}
        {x.people.map((p) => (
          <article key={p.key} className="capture-card">
            <header>
              <b>{p.name}</b>
              <span className="tag">{p.known ? "已在你的世界里" : "新"}</span>
              <Remove k={p.key} />
            </header>
            <Field label="情况" value={p.situation} onChange={(v) => edit("people", p.key, { situation: v })} />
            <Field label="TA 做了什么" value={p.did} onChange={(v) => edit("people", p.key, { did: v })} />
            {!p.known && <Field label="怎么认出 TA" value={p.handle} onChange={(v) => edit("people", p.key, { handle: v })} />}
          </article>
        ))}
      </section>
      <section>
        <h3>项目 / 组织 <small>{x.things.length}</small></h3>
        {!x.things.length && <p className="src">没有找到项目或组织。</p>}
        {x.things.map((t) => (
          <article key={t.key} className="capture-card">
            <header>
              <b>{t.name}</b>
              <span className="tag">{t.known ? "已在你的世界里" : kindLabel(t.kind)}</span>
              <Remove k={t.key} />
            </header>
            {!t.known && (
              <>
                <Field label="可能发生" value={t.event} onChange={(v) => edit("things", t.key, { event: v })} />
                <Field label="取决于" value={t.dependency} onChange={(v) => edit("things", t.key, { dependency: v })} />
                <Field label="想预测" value={t.prediction} onChange={(v) => edit("things", t.key, { prediction: v })} />
              </>
            )}
          </article>
        ))}
      </section>
      <section>
        <h3>关系 <small>{x.links.length}</small></h3>
        {!x.links.length && <p className="src">没有找到关系。</p>}
        {x.links.map((l) => (
          <article key={l.key} className="capture-card">
            <header>
              <b>
                {name(l.from)} → {name(l.to)}
              </b>
              <Remove k={l.key} />
            </header>
            <div className="capture-row">
              <input aria-label="关系" value={l.label} onChange={(e) => edit("links", l.key, { label: e.target.value })} />
              <select aria-label="方向" value={l.direction} onChange={(e) => edit("links", l.key, { direction: e.target.value as "up" })}>
                <option value="up">有帮助</option>
                <option value="down">有阻碍</option>
              </select>
              <select aria-label="强度" value={l.strength} onChange={(e) => edit("links", l.key, { strength: e.target.value as "weak" })}>
                <option value="weak">弱</option>
                <option value="medium">中</option>
                <option value="strong">强</option>
              </select>
            </div>
          </article>
        ))}
        <h3>待决定 <small>{x.decisions.length}</small></h3>
        {!x.decisions.length && <p className="src">没有需要做的决定。</p>}
        {x.decisions.map((d) => (
          <article key={d.key} className="capture-card">
            <header>
              <b>{d.text}</b>
              <Remove k={d.key} />
            </header>
            <label>
              <span>关于</span>
              <select value={d.about} onChange={(e) => edit("decisions", d.key, { about: e.target.value })}>
                <option value="">从描述里找</option>
                {[...x.people, ...x.things].map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          </article>
        ))}
      </section>
    </div>
  );
}

/** The last save, shared by every mounted box: Today swaps its first-run layout for the
 * full one while a save is still running, and the new box must show its result. */
let lastSaved: Saved[] | undefined;
const watchers = new Set<(s: Saved[] | undefined) => void>();
const share = (s: Saved[] | undefined) => {
  lastSaved = s;
  watchers.forEach((w) => w(s));
};

/**
 * One box on Today: describe a conversation or event in your own words, and it is sorted
 * into people, projects, links and decisions. What the rules cannot tell is asked in a
 * pop-up; nothing is saved until you choose to.
 */
export function Capture({ known, onSaved }: { known: Known[]; onSaved?: () => void }) {
  const [text, setText] = useState("");
  const [x, setX] = useState<Extracted>();
  const [asks, setAsks] = useState<Gap[]>([]);
  const [busy, setBusy] = useState(false);
  const [saved, keep] = useState<Saved[] | undefined>(lastSaved);
  useEffect(() => {
    watchers.add(keep);
    return () => void watchers.delete(keep);
  }, []);
  const setSaved = share;

  const sort = (next: Extracted) => {
    const placed = place(next);
    const open = gaps(placed);
    setX(placed);
    setAsks(open);
  };
  const store = async (confirm: boolean) => {
    if (!x) return;
    setBusy(true);
    try {
      setSaved(await save(x, confirm));
      onSaved?.();
    } finally {
      setBusy(false);
    }
  };
  const empty = x && !x.people.length && !x.things.length && !x.decisions.length;

  if (saved)
    return (
      <section className="capture" aria-label="今天发生了什么">
        <h2>已保存</h2>
        <ul className="capture-saved">
          {saved.map((s, i) => (
            <li key={i} data-ok={s.ok}>
              {s.ok ? "✓" : "✗"} {s.href ? <Link href={s.href}>{s.label}</Link> : s.label}
              {s.why && <small> · {s.why}</small>}
            </li>
          ))}
        </ul>
        <div className="actions">
          <button className="btn btn-p" onClick={() => (setSaved(undefined), setX(undefined), setText(""))}>
            再记一段
          </button>
          <Link href="/world">在 World 里查看</Link>
        </div>
      </section>
    );

  return (
    <section className="capture" aria-label="今天发生了什么">
      <h2>今天发生了什么？</h2>
      <p className="src">用自己的话写一段对话或事情。我会把里面的人、项目、关系和要做的决定分好类，缺什么再问你。只在本机处理，不调用模型，什么也不会发出去。</p>
      <textarea
        rows={x ? 2 : 4}
        value={text}
        placeholder={"例如：" + EXAMPLE}
        onChange={(e) => (setText(e.target.value), setX(undefined))}
      />
      <div className="actions">
        <button className="btn btn-p" disabled={!text.trim() || busy} onClick={() => sort(extract(text, known))}>
          整理
        </button>
        {!text && (
          <button className="btn" type="button" onClick={() => setText(EXAMPLE)}>
            用示例试试
          </button>
        )}
      </div>
      {x && asks.length > 0 && <Ask key={asks.map((a) => a.item + a.field).join()} x={x} asks={asks} onDone={sort} onCancel={() => setX(undefined)} />}
      {x && !asks.length && (
        <>
          {empty ? (
            <p className="src">没有在这段话里找到人名、项目或决定。可以写上名字，比如“和 Maya 开会”“Atlas 项目”。</p>
          ) : (
            <>
              <Review x={x} set={setX} />
              <div className="actions">
                <button className="btn btn-p" disabled={busy} onClick={() => store(true)}>
                  {busy ? "保存中…" : "确认并保存"}
                </button>
                <button className="btn" disabled={busy} onClick={() => store(false)}>
                  先存为草稿
                </button>
                <span className="src">草稿会出现在 World 的待审核列表里；关系和待决定的事要等人物、项目确认后才能保存。</span>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

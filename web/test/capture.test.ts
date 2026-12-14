import { describe, expect, it } from "vitest";
import { answer, extract, gaps, place } from "../src/capture/extract";

const zh =
  "今天下午和Maya开会，聊了Atlas项目的进度。我请她看初稿时，Maya答应周五前把审稿意见发给我。" +
  "小王说Atlas项目可能要延期到下周三。我在纠结要不要让Maya先看第二节。";

describe("one-box capture", () => {
  it("sorts a Chinese description into people, a project, links and a decision", () => {
    const x = extract(zh);
    expect(x.people.map((p) => p.name).sort()).toEqual(["Maya", "小王"]);
    expect(x.things.map((t) => [t.name, t.kind])).toEqual([["Atlas", "work/project"]]);
    const maya = x.people.find((p) => p.name === "Maya")!;
    expect(maya.did).toBe("答应周五前把审稿意见发给我");
    expect(maya.situation).toBe("我请她看初稿时");
    const atlas = x.things[0];
    expect(atlas.event).toBe("延期");
    expect(atlas.dependency).toContain("Maya");
    expect(x.links).toHaveLength(2);
    expect(x.decisions).toHaveLength(1);
    expect(x.decisions[0].about).toBe(maya.key);
  });

  it("asks only for what it could not tell", () => {
    const x = extract(zh);
    const asked = gaps(x).map((g) => g.label);
    // Maya's situation and behaviour came from the text; how to identify her did not.
    expect(asked).toContain("怎么认出 Maya？邮箱、微信号或常用名");
    expect(asked.some((l) => l.startsWith("这是在什么情况下发生的？（Maya）"))).toBe(false);
    // 小王 said something but in no stated situation.
    expect(asked).toContain("这是在什么情况下发生的？（小王）");
  });

  it("matches names already in the world and asks only when it happened", () => {
    const x = extract("Dan said the Cedar launch will slip to next week.", [{ id: "dan", name: "Dan", kind: "people/person" }]);
    expect(x.people[0]).toMatchObject({ name: "Dan", known: "dan", did: "said the Cedar launch will slip to next week" });
    expect(x.things.map((t) => t.name)).toEqual(["Cedar"]);
    expect(gaps(x).filter((g) => g.item === x.people[0].key).map((g) => g.field)).toEqual(["situation"]);
  });

  it("puts a name it cannot place to the person, and moves it once answered", () => {
    const x = extract("下午讨论了《北极星》，大家意见不一。");
    expect(x.unsure.map((u) => u.name)).toEqual(["北极星"]);
    const g = gaps(x).find((g) => g.field === "as")!;
    const y = place(answer(x, g, "work/project"));
    expect(y.unsure).toEqual([]);
    expect(y.things.map((t) => [t.name, t.kind])).toEqual([["北极星", "work/project"]]);
  });

  it("finds nothing in text without names", () => {
    const x = extract("今天有点累。");
    expect([x.people, x.things, x.links, x.decisions, x.unsure].every((l) => l.length === 0)).toBe(true);
  });
});

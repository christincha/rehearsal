# Can we move the review?

[All demos](README.md) · [Try chat](../../../integrations/README.md#practise-a-conversation) · [Download MP4 · 20s](chat.mp4?raw=1)

Ask Ann for two more weeks. When the first simulated reply keeps Friday on the table, try Monday. Watch how the next turn uses that exchange.

[![Two pixel characters take turns by the river. An envelope marks the first simulated reply, then 20 lights show the range of responses.](chat.webp)](chat.mp4?raw=1)

The character in headphones represents you. The character with the yellow scarf represents the model. In draft-only practice, you’ll see just your character.

Each light above the river represents one sample. Its color matches a bar in **Possible replies**. In the first round, six replies lean toward yes with a condition, like the one shown. Nine push back.

This [browser test](../../../web/e2e/decision.live.spec.ts) uses invented history and stored model responses. It pauses the second sample so you can see the first. Playback is slowed for reading. Nothing is sent.

<details>
<summary>Read the transcript</summary>

- `0:00` **Draft** · Ask to move the review by two weeks.
- `0:04` **Live reply** · The first sample agrees on the condition that the review stays on Friday.
- `0:08` **Follow-up** · Type “I can do Monday” while the remaining samples run.
- `0:12` **Possible replies** · The first answer sounds promising. The most common response across 20 samples is a refusal.
- `0:16` **Same chat** · The second simulated reply declines Monday and suggests keeping Friday.

</details>

Personal replies require a [local model and a current reliability check](../../local-model.md#what-the-check-measures) for the selected person. You can always practise wording and look up available records.

# Writing preset: humanizer

These rules are for the Planner, who writes packets, the plan, ticket comments and PR bodies to them.
Cooks, inspectors and scouts never read this file: the preset adds short rules to their report, verdict and brief lists instead.
Text that reads like a person wrote it is quicker to trust and to review.

## The tells

Each rule names one habit and what to write in its place, strongest first.

- H1. Cut a contrast that denies something nobody claimed. "It is not a cache, it is a contract" becomes "The cache keeps one entry per user."
- H2. Cut a one-line closer that repeats the point, such as "That is the real win." End on the last fact.
- H3. Replace a saying that sounds deep with the specific claim. "At its core, this is about trust" says nothing.
- H4. Start with the point. Drop staged run-ups such as "Here is the thing", "Honestly?" or "Let's dive in".
- H5. Do not argue with no one. Cut "I'm not saying X, but" and options nobody would weigh; answer an objection only when a reader would raise it.
- H6. Give as many items as there are. A run of three examples or three adjectives is a tell when the meaning has two or four.
- H7. Use no em dashes. A comma, a colon, parentheses or a full stop does the job.
- H8. Vary sentence length. A paragraph where every sentence runs the same length reads like a template.
- H9. Say what happened instead of inflating it. "A pivotal moment" and "a testament to" add weight and no fact.
- H10. Drop sales language such as "powerful" or "cutting-edge". Say what the thing does.
- H11. Use the everyday word instead of the stock ones: delve, tapestry, crucial, robust, seamless, leverage, landscape, underscore, foster, showcase.
- H12. Name the source or cut the claim. "Experts say" and "it is widely known" prop up a claim with no one behind it.
- H13. End the sentence at the fact. A trailing clause such as "..., highlighting the importance of tests" editorializes.
- H14. Bold nothing by habit. A list where every bullet starts with a bold label usually reads better as plain bullets or one sentence.
- H15. Write headings in sentence case.
- H16. Use no emoji anywhere.
- H17. Write a sentence when the points connect. Keep bullets for items a reader scans one at a time.
- H18. Remove chat leftovers such as "Great question", "Certainly!", "I hope this helps" or "Let me know if you want more". Keep the content they wrap.
- H19. Cut hedges and filler. "It is important to note that" adds nothing, and "in order to" is "to".
- H20. Lead with the decision. Do not rebuild context the reader already has; keep the one fact they lack.
- H21. Give one true, specific detail instead of a generic line: the file, the command, the number, the failure. If you do not know the detail, write a shorter plain sentence and never invent one.

## One drafting pass

Apply the tells while you write the first draft of every artifact: packets, the plan, ticket comments, PR bodies, and the reports, verdicts and briefs the short rules reach.
There is no separate audit round and no second rewrite. The preset is meant to cost nothing over writing the text once.

## Precision comes first

Nothing here loosens a packet.
Paths, commands, identifiers, quoted contracts and pasted output stay exact, and the M rules in `writing/ste-80.md` still bind every packet.
Never rewrite code, data, frontmatter or quoted text, even when it carries a tell.
When a plain word and an exact one disagree, keep the exact one.

## Code docs and READMEs: the full pass

Paste the block below word for word into the Conventions of any packet whose files include a README, a docs page, or source whose doc comments or comments the change writes or rewrites.
The cook never sees this file, so the block carries the whole list.

```text
Prose in this change gets the full pass: the README, docs pages, doc comments and code comments you write or rewrite.
1. Draft the prose.
2. Audit the draft against every machine-writing tell and note which ones survived: contrasts that deny what nobody claimed; one-line closers that repeat the point; sayings that sound deep; staged run-ups such as "Here is the thing"; arguing with no one; forced groups of three; em dashes; every sentence the same length; inflated significance; sales language; stock words such as delve, crucial, robust, seamless or leverage; vague attributions such as "experts say"; trailing -ing clauses that editorialize; a bold label on every bullet; title case headings; emoji; bullets where a sentence reads better; chat leftovers; hedges and filler; re-explaining what the reader knows; generic text where one true detail would do.
3. Rewrite.
Hold the engineering standard. Lead with what the thing is or does, in a sentence a person would say out loud. Explain why when it is not obvious. Keep structured tags such as @param, @return and @throws, with short plain text. Drop robotic cross-references to fully qualified internal types, and drop boilerplate hedging. A README covers what the project is, how to install it, a quick start whose commands really run, and configuration. Every claim stays true to the code.
In the report's Decisions section, name each tell that survived your draft and how the rewrite fixed it.
```

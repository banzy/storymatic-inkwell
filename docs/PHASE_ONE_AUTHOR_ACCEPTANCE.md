# StoryMatic: author acceptance session

Purpose: determine whether the standalone ghostwriter represents the author's intentions faithfully and supports a safe revision journey. This is an author-led evaluation, not an automated quality score or a development session for HappyVille. Allow 60–90 minutes plus model processing time. Use a short synthetic story or material the author chooses. Confirm the configured model and the material being sent to the model provider before starting; generation may incur charges.

## Preparation

- Use a separate test project and a supervised worker with a disposable test database or a project whose backup has been verified. Start the application and worker using the instructions in [Phase One operations](PHASE_ONE_OPERATIONS.md).
- Prepare a few paragraphs in the author's own words, including a deliberate unresolved question and one protected fact. Identify any text containing earlier assistant suggestions as mixed, rather than attributing all of it to the author.
- Prepare one consequential change and one explicitly protected character, scene or fact. The facilitator should record the original text and version number, without supplying an answer to the author.
- Export a project backup after all work has saved and the worker is idle. Store it privately: it contains manuscript text, sources and draft history.

## Session

1. Start a project, supply the material and build a draft. Ask the author to identify where the draft matches their intentions, where it misattributes or invents, and what they would need to correct. Inspect unresolved editorial findings and the cited evidence.
2. Propose the consequential change. Review its scope and consequences, approve the intended changes, and wait for the worker. Compare the new version with the previous one: did the change reach the necessary places, and did the protected material remain intact? Record omissions, unintended changes and misleading explanations.
3. Restore the earlier version as a new version. Confirm the original content returns and the later decision is excluded from a subsequent build unless the author introduces it again. Earlier versions should remain available.
4. Export the saved project backup and import it from the projects screen. Open the separate imported project; compare manuscript scenes, source entries, versions and a restored version. Confirm the original project remains available. Export manuscript Markdown and check scenes that were never opened in this session.
5. In a disposable environment, have the facilitator interrupt a running worker, restart it and observe recovery and the final status. Check that the author can still find saved work. Record any manual recovery, duplicate work or ambiguous status. Do not interrupt a project containing irreplaceable work.

## Record and decision

For each step capture: version and project identifiers, configured model, elapsed time, the author's assessment, corrections required, unresolved findings, and any loss or unintended change. The author should explicitly say whether they recognize their story and whether the proposed changes preserve their intent. Record pass, concern or fail for attribution, revision scope, restoration, backup round trip, interruption recovery and overall usefulness. A failure involving lost text, incorrect attribution of a consequential decision, unapproved changes or an unrecoverable project blocks acceptance until investigated and retested. Editorial quality and usability remain author judgments; a technically successful run is not acceptance by itself.

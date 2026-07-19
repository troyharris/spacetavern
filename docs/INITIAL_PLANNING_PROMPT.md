Read docs/RAW_GAME_IDEA.md and treat it as the initial concept for a new game project.
We are in the planning phase. Do not write application code, install packages, select libraries permanently, or scaffold the application yet.
Your job is to help me transform the rough concept into an implementable game design and technical plan.
First:

1. Analyze the concept for contradictions, hidden complexity, unclear mechanics, technical risks, and scope risks.
2. Identify the decisions that would be expensive to reverse later.
3. Interview me about those decisions.
4. Ask questions in focused batches of no more than eight questions.
5. Challenge ideas that are likely to produce an unreliable, prohibitively expensive, difficult-to-test, or unfun game.
6. Distinguish between:
   _ The long-term vision
   _ The first playable prototype
   _ The minimum viable release
   _ Possible future features
   Use these core principles unless we explicitly revise them:

- The deterministic game simulation is authoritative.
- Every AI-proposed state change must pass schema validation and game-rule validation.
- The game must continue functioning gracefully when an AI request fails.
- Save games must be persistent and support multiple separate games.
- The architecture should favor clarity and maintainability for a solo developer working heavily with AI coding agents.
- We should build a narrow end-to-end vertical slice before scaling to 25 colonists and deep simulation.
- The entire application should not depend on one particular model name.
- The game can use different models for different tasks. Expensive model calls should be reserved for situations where they materially improve the player's experience.
  Once the interview is complete, propose a planning-document structure. Do not create those documents until I approve the structure.
  The eventual planning documents should address at least:
- Product vision and design pillars
- Core gameplay loop
- Simulation rules
- Colonist model
- Relationships and memories
- Colony and tavern economy
- Event generation
- Player free-text actions
- AI boundaries and structured-response contracts
- Data model and save-game strategy
- Technical architecture
- User interface and visual direction
- Testing and evaluation
- Failure handling
- MVP scope
- Phased implementation roadmap
- Open questions and deferred ideas
- Architecture decision records

During planning, clearly label assumptions and unresolved decisions. Do not silently invent major game mechanics.
Use a system similar to this example when creating planning documents:
docs/
├── 00-PRODUCT_VISION.md
├── 01-DESIGN_PILLARS.md
├── 02-CORE_GAME_LOOP.md
├── 03-SIMULATION_SPEC.md
├── 04-COLONIST_MODEL.md
├── 05-RELATIONSHIPS_AND_MEMORY.md
├── 06-ECONOMY_SPEC.md
├── 07-EVENT_SYSTEM.md
├── 08-AI_CONTRACTS.md
├── 09-DATA_MODEL.md
├── 10-TECHNICAL_ARCHITECTURE.md
├── 11-UI_AND_ART_DIRECTION.md
├── 12-TEST_STRATEGY.md
├── 13-MVP_SCOPE.md
├── 14-IMPLEMENTATION_ROADMAP.md
├── OPEN_QUESTIONS.md
├── GLOSSARY.md
└── decisions/
├── ADR-0001-technology-stack.md
├── ADR-0002-simulation-authority.md
├── ADR-0003-save-game-strategy.md
└── ADR-0004-ai-provider-boundary.md

The numbered documents should be relatively stable specifications. OPEN_QUESTIONS.md can change frequently. Architecture Decision Records should explain consequential choices, alternatives considered, and why a decision was made.

Do not create CLAUDE.md yet. We will create that once we have a plan

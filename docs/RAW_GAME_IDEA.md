# Space Tavern

I want to create a text based browser game where the user runs a tavern on a small research colony on a remote planet. Here are some of the features of the game:

- Uses AI to generate randomized events that creates immersive stories
- A simulation of all of the colonists
  - Each colonist has a backstory, job, relationships, evolving stories and personal money affect how much time colonists will spend at the tavern.
  - Events and relationships with the user affect
  - Colonists come and go in from the cantina in line with with their simulation
  - Life and death stakes. Colonists can die or leave (rare). If a colonist leaves then a new colonist takes their place.
- A dynamic economy of the colony and tavern
  - Random events can affect the health of the economy of the colony, affecting wages
  - Random events affect the cost of drinks for the tavern to purchase to sell
  - User can set prices of the tavern that affects profit levels and how much colonists will drink
- Random events happen, some of them outside of the user’s control, sometimes the user must made decisions.
  - Events that require the user to make decisions allow for the user to type in plain text
  - The AI parses events and responses and sends responses in highly structured JSON that includes the response text to the user but also any data to update the game’s simulation of economy, relationships, story, etc
- The game is a sandbox and can go on infinately and can only end if the tavern or colony goes bankrupt or if there is a catastrophic event that destroys the colony.
- The game is turn based based on the hours the tavern is open. The user clicks to advance time by one hour where we can get a random event, colonists coming and going, purchases made, colonists interacting with each other or the user. At the end of the day, the user gets a summary of what happened that day.

## Technical details

- The tech stack is not yet determined. AI will be coding this project so we want something that is easy for AI coders (such as Claude Code) to maintain.
- We want it to be easy to run locally with a persistant database so users can come back to an existing game. Should support multiple games
- Art style is text based that looks 1980s sci-fi (think the original Alien movie) with pixel art backgrounds (user can provide artwork for the game).
  - Player portraits are dynamic and created each game using an image generation AI that is very constrained to the style and format the game requires.
- Uses the OpenAI API in a model agnostic way (user can pick between more expensive models for more robust events or cheaper models). Since AI is non-deterministic, the game must have ways to check JSON payloads and make sure they are accurate and a way to elegantly handle unexpect AI responses.

## Game details

- 25 starting colonists plus the user (user names themselves)
- User can write their backstory or have the AI write one for them
- A deep simulation that keeps track of money, relationship status (how colonists feel towards each other and towards the user), a bio that is constantly updated with important information as events happen, age, any romance with other colonists, health issues, emotional state, etc (anything else that you think could add to this). The game keeps a running diary (summarized so it doesn’t get too long) of the colonist’s time on the planet and major events that have happened to them
- An hour advancement of the game can have none, one, or more of the following happen:
  - A global colony event outside of the control of the player
  - A tavern based decision that the user must type in what they do
  - An interaction between a colonist and the player (player can type in their response, reaction, etc)
  - An interaction between two or more colonists (sometimes the player can intervine, othertimes it is something that just happens)
  - One or more colonists purchase drinks (updating stock of the tavern, money, etc)
  - Colonists can come to the tavern
  - Colonists can leave the tavern
- The game keeps track of everyone in the tavern at any point
- Due to the fact that the user can type anything in as a response, the AI should try to roll with things as best as possible
  - For example: A colonists spills a drink so the user types in that the punch the colonist: This is a drastic measure but the AI should treat it as if it has happened and figure out what that means for the simulation. Possibly the colonists that got punched hates the user and tavern and never returns. The other colonists that saw the act happen might also lose a lot of fondness for the tavern and visit less or order less.
  - Another example: The user makes a romantic pass at a colonist. The AI must determine how the colonists reacts. Maybe the colonists rejects the advance but secretly likes the user more and eventually a romance can happen. Enough interactions and the user can ask the colonist to marry them.
- The fun of the game is in the imaginative and emergent story lines that pop up in the game. No two games are alike.
- Colonists can die or leave but it is rare. When that happens a new charater shows up with their own generated bio, portrait and details.

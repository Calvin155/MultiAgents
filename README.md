# Multi Agents

A retro web app with a shelf of AI agents and a Manager that hands them work, powered by free OpenRouter models.

## Run it

Needs Node 22.18 or newer.

1. `npm install`
2. Create a `.env` file (see Settings below)
3. `npm run dev`, then open http://localhost:5173

To try it on your phone, run `npm run dev:phone` instead and open the `Network` address it prints.
Your phone must be on the same Wi-Fi. Anyone on that network can use the app while it runs.

## Accounts and saved information

The first person to open the app creates the owner account, so do that as soon as it is running.
The owner adds accounts for other people from their account page, which opens from the username at the top of the page.

Preferences, meals and workouts are saved per person in a SQLite database, `data/app.db`. Agents with a `memory` setting can read and add to them.
They are sent to the AI model when you chat with those agents.

"About you" on the account page is a short profile that every agent reads, to fit its answers to that person. Unlike the saved details above, agents with web access see it too, so keep private things out of it.

The profile can learn. With "Learn from what I type" on, new messages are kept until a daily check, where an AI model suggests profile updates. That uses about 1 free request a day, and only if there are at least 3 new messages. Nothing is added until the person accepts it, and the messages are deleted after each check. It is off until each person switches it on, and never reads replies or web pages.

"Save answer" under a reply keeps it on the Saved page, which works from any device. Chats themselves stay in the browser they were typed in.

Locked out? Run `node server/reset-password.ts <username>` to get a new password. With Docker, put `docker compose exec app` in front.

## The Manager

The first page is the Manager, called Otto. To rename it, change `MANAGER_NAME` in `src/TopBar.tsx`. Type a request or tap a ready-made prompt, and it becomes a task.

- The Manager picks the best agent. It can split a request with separate parts into up to four tasks
- Up to three tasks run at the same time. The rest wait their turn. Set `TASKS_AT_ONCE` in `.env` to change that
- Tasks run on the server, so you can close the app and come back for the results. After a restart, unfinished tasks start again
- "Carry on in chat" on a finished task opens that agent's chat with the result in it

Each person only sees their own tasks. The Agents page is for chatting with one agent directly.

## Research

Researcher works in the background: it plans questions, searches, reads pages, keeps only facts whose quotes it can find on the page, then writes a report and checks it.
One report runs at a time. A followed topic gets a new report every week.

With Docker, searches use SearXNG, a private search service that starts beside the app. Without it, as on a laptop, only Wikipedia and Hacker News links are searched.
Research topics are sent to the search sites and the AI models.

Web pages can hide instructions meant to trick an AI, so agents with web access can't see saved preferences, meals and workouts, can't reach the home network, and can only open links that came from you, a search or a news feed.

## Free limits

OpenRouter allows 50 free requests a day on an account that has never bought credit, shared by everyone using the app. It has raised that to 1,000 a day for accounts that have bought 10 credits.
A chat reply uses at least 1, more if the agent uses tools. A research report uses about 7. A task uses the same as a chat reply, plus 1 if the Manager has to choose the agent. Ready-made prompts skip that.
When the limit is reached, tasks and research wait for the reset and carry on by themselves.

## Read aloud

Every reply has a "Read aloud" button. "Voice settings" under the chat box sets the voice and speed, and can read new replies automatically.
It uses the voices on each phone or computer, so the settings are saved per device.

## Settings

Create a file called `.env` in the project folder. It holds your API key, so it is never uploaded to GitHub.

```
OPENROUTER_API_KEY=paste-your-key-here
MODELS=particle-ai/particle-1:free,prime-intellect/intellect-4:free,z-ai/glm-5.3:free,google/gemma-4-31b-it:free,openrouter/free
PORT=3001
HOST=127.0.0.1
```

- Get a key from https://openrouter.ai/keys
- `MODELS` are tried in order. Only `openrouter/free` and names ending in `:free` are accepted
- Optional: add `HOME_TOWN=Your town, Country` so Weather knows where you live. It is sent to the AI model and the forecast service
- `HOST=127.0.0.1` means this computer only. Docker ignores it and opens the app to your home network

## Add an agent

Make a folder in `agents/` with two files, then refresh the page:

- `prompt.md`: the agent's instructions
- `agent.json`: how it appears

```json
{
  "name": "Chef",
  "tagline": "Dinner from whatever is in the fridge",
  "color": "#f0785a",
  "starters": ["A 20 minute dinner for four"],
  "ideas": ["Plan five easy dinners for this week"],
  "model": "z-ai/glm-5.3:free"
}
```

`starters` are shown in the agent's chat. `ideas` are optional and become ready-made prompts on the Manager page, so write ones that need no follow-up question.
The Manager chooses agents by their name and `tagline`, so make the tagline say what the agent is for.

`model` is optional and is tried before the ones in `.env`. Paid models are ignored.

Four optional extras in `agent.json`:

- `"feeds": [{ "name": "BBC World", "url": "https://..." }]` gives the agent the latest headlines from those RSS feeds (refreshed every 10 minutes)
- `"tools": ["weather"]` lets the agent look up live forecasts from Open-Meteo. Tools are defined in `server/tools.ts`
- `"tools": ["web"]` lets the agent search and read the web. It can't be combined with `memory`
- `"tools": ["pi"]` lets the agent check the health of the computer running the app. It can look but not change anything
- `"memory": ["preference", "meal", "workout"]` lets the agent see and save those kinds of information about the person
- `"output": "lesson"` saves its HTML replies as pages in `lessons/`. Delete a file there to remove a lesson

## Run it on the Raspberry Pi with Docker

Needs the 64-bit Raspberry Pi OS and Docker with the Compose plugin.

1. Clone this repository on the Pi and go into its folder
2. Create `.env` there with `nano .env` (see Settings above)
3. In the project folder, run `docker compose up -d --build`
4. Open `http://<pi-address>:3001` from any device at home. `hostname -I` on the Pi shows its address

It starts again by itself when the Pi restarts, unless you stopped it.

| To do this | Run |
| --- | --- |
| Update to the latest version | `git pull && docker compose up -d --build` |
| Apply a change to `.env` | `docker compose up -d` |
| Read the logs | `docker compose logs -f` |
| Stop it | `docker compose down` |
| Copy lessons out | `docker compose cp app:/app/lessons ./lessons-copy` |
| Delete a lesson | `docker compose exec app rm lessons/<file>.html` |

- New or edited agents in `agents/` only need a page refresh
- `docker compose down -v` also deletes every account, all saved information and every lesson
- To back up the database, run `docker compose stop`, then `docker compose cp app:/app/data ./backup`, then `docker compose start`. Keep the copy private
- To change the port, set `PORT` in `.env`. For another time zone, add a line like `TZ=Europe/Dublin`

### Use it away from home, with https

1. Install Tailscale on the Pi and on each phone and laptop, all signed in to the same account
2. On the Pi, run `sudo tailscale up --hostname=pi --accept-dns=false`. Without `accept-dns=false`, the app's container may not be able to look up internet addresses
3. In the Tailscale admin console, open DNS and choose Enable HTTPS
4. On the Pi, run `sudo tailscale serve --bg 3001`. It prints the `https` address and keeps working after a restart

Never use Tailscale Funnel or forward the port on your router: both would put the app on the public internet.

Once `https` works everywhere you need it, you can add `BIND=127.0.0.1` to `.env` and run `docker compose up -d`. The plain `http` address then stops working, and every device needs Tailscale, even at home.
Chats are saved in each browser. Lessons are saved on the server, so everyone at home can open them.

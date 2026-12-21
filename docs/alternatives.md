# Self-hosted Discord alternatives compared

Hoffle, Stoat, Fluxer, Haven, Matrix (Element), Spacebar, Mattermost, Rocket.Chat, Mumble and TeamSpeak, side by side: what each one is best at, and what it takes to run it yourself. We make Hoffle, so read this knowing that; every section also says when to pick something else.

Checked in December 2026 against each project's own documentation and repository. Something out of date? [Open an issue](https://github.com/Coxaexs/Hoffle/issues).

## Short answer

- **A friend group that wants voice, screen sharing, music and game night in one place:** [Hoffle](https://hoffle.online). Free, AGPL-3.0, starts with `docker compose up -d`, or use [chat.hoffle.online](https://chat.hoffle.online) without hosting anything.
- **The closest thing to Discord with a large hosted community:** Stoat (formerly Revolt) or Fluxer.
- **The smallest server to run, with your Discord message history imported:** Haven.
- **Federation, and end-to-end encrypted rooms:** Matrix with Element.
- **A workplace:** Mattermost or Rocket.Chat.
- **Voice and nothing else:** Mumble.

## Side by side

| Project | Best for | Licence | Voice and screen sharing | Self-hosting |
| --- | --- | --- | --- | --- |
| **Hoffle** | Friend groups, music, D&D | AGPL-3.0 | Both; 1080p60 screen sharing with sound | Docker Compose; 1 GB of RAM works, 2 GB is comfortable |
| **Stoat** (was Revolt) | Discord-style communities | AGPL-3.0 | Both | Docker Compose; the project suggests at least 2 vCPUs and 2 GB of RAM |
| **Fluxer** | Friends and communities | AGPL-3.0 | Voice calls built in | One container, a systemd service or a Kubernetes pod |
| **Haven** | Small private groups | AGPL-3.0 | Both, several screens at once | One container, or no Docker; about 100 MB of RAM for a group of friends |
| **Matrix + Element** | Federation and encryption | AGPL-3.0 (Synapse, Element Call) | Through Element Call, which uses LiveKit | A homeserver such as Synapse, plus the call services |
| **Spacebar** | Running Discord-compatible clients and bots | AGPL-3.0 | Has a WebRTC server | Server and client are set up separately |
| **Mattermost** | Teams at work | Open core | 1:1 calls with screen sharing; group calls need a paid plan | Docker or packages |
| **Rocket.Chat** | Organisations | MIT, with separately licensed enterprise parts | Voice calls | Docker or packages |
| **Mumble** | Low-latency voice | Open source (BSD-style) | Voice only | One small server program |
| **TeamSpeak** | Gaming voice | Closed source | Both, in TeamSpeak 6 | Server download |

## Hoffle

Hoffle is a free, open-source chat app for friend groups. Voice channels, 1080p60 screen sharing with sound, a music bot everyone hears in sync, Watch Together, D&D tools (3D dice, battlemaps, a 5e compendium), shared 3D rooms, and more than 17 themes, including a full Windows Live Messenger-style one. Direct messages are end-to-end encrypted.

It can copy a Discord server's channels, roles and permissions from a server template link, and discord.js and discord.py bots connect to it without changes.

**Pick something else if** you need finished phone apps today (Hoffle runs in the phone's browser and can be added to the home screen), a public community of thousands, end-to-end encrypted channels (Hoffle encrypts direct messages, not server channels), or a project with a long track record: Hoffle is young and mostly made by one person.

## Stoat (formerly Revolt)

The best-known open-source Discord lookalike, with a hosted version at stoat.chat. Its self-hosting repository notes that most official clients don't support self-hosted instances yet; the web client does. Pick it for a familiar layout and a bigger existing community.

[Stoat self-hosting](https://github.com/stoatchat/self-hosted)

## Fluxer

Chat and voice for friends and communities, hosted or self-hosted. The self-hosted version runs as a single service with its database, voice and web app inside, and has install guides for many NAS systems. Pick it if you want a Discord-like app with a much larger project behind it than Hoffle.

[Fluxer self-hosting](https://docs.fluxer.com/self-hosting/)

## Haven

A light private server that one person runs and everyone else joins with a code. Voice, screen sharing, encrypted direct messages and an Android app. Unlike Hoffle, it can import your whole Discord message history, and it needs far less memory. Pick it if those matter more to you than the music, tabletop and 3D rooms.

[Haven on GitHub](https://github.com/ancsemi/Haven)

## Matrix and Element

An open protocol, not one app: people on different servers can talk to each other, and rooms can be end-to-end encrypted. The price is more to set up, especially for group calls. Pick it for privacy across organisations or if federation is the point.

[Synapse](https://github.com/element-hq/synapse) · [Element Call](https://github.com/element-hq/element-call)

## Spacebar

A reimplementation of Discord's backend, meant to work with existing Discord clients and bots. Not every client connects. Pick it if compatibility with Discord's API is the goal in itself.

[Spacebar server](https://github.com/spacebarchat/server)

## Mattermost and Rocket.Chat

Both are closer to Slack than to Discord: channels, threads, integrations and administration for organisations. On Mattermost, group calls need a paid plan. Pick one of these for work, not for game night.

[Mattermost calls](https://docs.mattermost.com/end-user-guide/collaborate/make-calls.html) · [Rocket.Chat](https://github.com/RocketChat/Rocket.Chat)

## Mumble and TeamSpeak

Voice first. Mumble is open source, light and low-latency, without the message history and media of a chat app. TeamSpeak is closed source; version 6 adds screen sharing. Pick one if you only want to talk while you play.

[Mumble](https://www.mumble.info/) · [TeamSpeak](https://www.teamspeak.com/)

## Common questions

### What is the easiest self-hosted Discord alternative to install?

Several start with one or two commands. For Hoffle:

```bash
git clone https://github.com/Coxaexs/Hoffle.git hoffle
cd hoffle
docker compose up -d
```

Then open `http://localhost:8730`. The [self-hosting guide](self-hosting.md) covers HTTPS, backups and updates, and the [setup helper](https://hoffle.online/setup) writes the settings file for you.

### Which ones have voice chat and screen sharing for free?

Hoffle, Stoat and Haven all have both on your own server at no cost. Mattermost without a paid plan is limited to 1:1 calls.

### Can I move my Discord server?

To Hoffle: paste a Discord server template link and the channels, roles and permissions come along. Messages do not. If you need the old messages too, look at Haven.

### Do I have to host Hoffle myself?

No. [chat.hoffle.online](https://chat.hoffle.online) is free and runs the same code. Self-hosting is there if you want your data on your own machine.

### How does Hoffle compare with Discord itself?

See [Discord vs Hoffle](https://hoffle.online/vs-discord), row by row, including where Discord is the better pick.

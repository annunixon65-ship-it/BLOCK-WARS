# BLOCK WARS: REW

Online 3D voxel team-deathmatch FPS. Node.js + Socket.IO server, Three.js client, no build step.

## Run it

```bash
npm install
npm start            # http://localhost:3000   (PORT=8080 npm start to change the port)
```

Open the address in several browser tabs or on other computers on the same network
(`http://<your-LAN-IP>:3000`). To play over the internet, deploy the folder to any Node host
(Render, Railway, Fly.io, a VPS) or forward the port on your router. Requires Node 18+.

## How to play

1. Enter a name, then CREATE ROOM (4v4 or 6v6, public or password-protected) or JOIN ROOM.
2. Teams are balanced automatically. The host starts once each team has at least one player.
3. Five rounds. A round ends when one team is eliminated (or after 2:30: most players alive, then most health).
   The team with more round wins takes the match, then everyone returns to the lobby.

| Key | Action | Key | Action |
|---|---|---|---|
| W A S D | Move | Left click | Fire (hold for auto) |
| Shift | Sprint | R | Reload |
| Space | Jump | Tab | Scoreboard |
| Mouse | Aim | Esc | Pause menu |

## Project layout

```
server/server.js     authoritative server: rooms, passwords, teams, rounds, hit detection, reconnects
shared/map.js        REW maze generator + collision + ray tests (used by server AND client)
public/index.html    all screens (menu, browser, lobby, HUD, dialogs)
public/css/style.css tactical dark UI
public/js/main.js    menus, room browser, lobby, socket wiring
public/js/game.js    Three.js world, MP5 viewmodel, player models, movement, HUD
public/js/audio.js   synthesized gunshots/reload/hit sounds (no audio files)
```

## Server authority

- Clients send position/look at 20 Hz; the server rejects moves that are too fast, inside walls or out of bounds and snaps the client back.
- Shots are validated on the server: fire rate, ammo, reload state, server-side spread, wall occlusion and head/body hitboxes
  with ~100 ms lag compensation. Damage, kills, round and match results only come from the server.
- Private room passwords are salted + hashed (scrypt), checked server-side, and rate limited per player.
- A dropped player has 30 s to reconnect into a running match (identity is kept in localStorage); lobby grace is 15 s.
  If a whole team leaves mid-match the other team wins by forfeit.

## Tuning

Gameplay constants live at the top of `server/server.js` (`C`): health, damage, fire rate, reload time, round time.
The map layout is generated from the seed in `shared/map.js` (`generate(20260101)`); change the seed for a different maze.

### Phase 1: Setting Up the Server and Project

- [x] Install **Node.js** and **npm** on your computer. ✅ 2025-08-29
    
- [x] Create a new project folder and initialize it with `npm init -y`. ✅ 2025-08-29
    
- [x] Install the necessary packages: `npm install express socket.io`. ✅ 2025-08-29
    
- [x] Create a main server file (e.g., `index.js`) to host your application. ✅ 2025-08-29
    
- [x] Write the initial server code to set up Express and create a Socket.IO instance. ✅ 2025-08-29
    
- [x] Configure the server to serve static files from a `public` directory. ✅ 2025-08-29
    

---

### Phase 2: Building the Game Backend

- [x] Define the core game state object to store information like players, game phase, and counters. ✅ 2025-08-29
    
- [x] Create a `Player` class or object structure to manage player data (name, role, status). ✅ 2025-08-29
    
- [x] Implement game logic [[Functions]] for key actions: ✅ 2025-08-29
    
    - [x] `createGame()`: Generates a unique game code and initializes the state. ✅ 2025-08-29
        
    - [x] `addPlayer()`: Adds a new player to the game. ✅ 2025-08-29
        
    - [x] `assignRoles()`: Randomly assigns roles to all players. ✅ 2025-08-29
        
    - [ ] `startNightPhase()`: Manages the sequence of night actions.
        
    - [ ] `startDayPhase()`: Transitions the game to the day phase.
        
    - [ ] `handleVote()`: Processes player votes and determines the outcome.
        
- [ ] Set up Socket.IO listeners on the server to handle events from players:
    
    - [ ] `joinGame`
        
    - [ ] `selectRole`
        
    - [ ] `performAction`
        
    - [ ] `castVote`
        
- [ ] Implement Socket.IO emitters to send real-time updates to players.
    

---

### Phase 3: Creating the User Interfaces

- [ ] Create a `public` directory inside your project.
    
- [ ] Design and create the host interface in `host.[[HTML]]`.
    
    - [ ] Add controls for game setup and management.
        
    - [ ] Display the current game state and player information.
        
- [ ] Design and create the player interface in `player.[[HTML]]`.
    
    - [ ] Create a joining screen with fields for name and game code.
        
    - [ ] Design a hidden section to reveal the player's role.
        
    - [ ] Build the interface for night actions and voting.
        
- [ ] Link both [[HTML]] files to the Socket.IO client-side library.
    
- [ ] Write [[Javascript|JavaScript]] code to handle the user interface on both the host and player sides.
    
    - [ ] Listen for user input (button clicks, form submissions).
        
    - [ ] Emit events to the server using `socket.emit()`.
        
    - [ ] Listen for server broadcasts using `socket.on()`.
        

---

### Phase 4: Audio and Final Touches

- [ ] Integrate the browser's built-in **Web Audio [[API]]** or `SpeechSynthesisUtterance` for text-to-speech functionality.
    
- [ ] Add code to play and toggle background music during the game.
    
- [ ] Implement basic error handling and messaging for a better user experience.
    

---

### Phase 5: Testing and Deployment

- [ ] Run the server locally and test the entire game flow.
    
- [ ] Test the game on multiple devices and browsers to ensure compatibility.
    
- [ ] Choose a hosting provider (like **Heroku** or **Render**) and deploy your application.
    
- [ ] Test the deployed version of the game to ensure everything works correctly in a live environment.
    

![profile picture](https://lh3.googleusercontent.com/a/ACg8ocJAYtvP8y-czczvTJe9XHAMYLmNbz-oR7ngdc0DCbpEw7LB0g=s64-c-mo)
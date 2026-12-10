const express = require('express');
const http = require('http');
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: "*", methods: ["GET", "POST"] }
});

app.use(express.static('public'));

const rooms = {};

// Константы игры
const TICK_RATE = 120; // мс на шаг
const COLS = 24;
const ROWS = 24;

function createRoom(hostId) {
    const roomId = Math.random().toString(36).substring(2, 8);
    const room = {
        id: roomId,
        hostId: hostId,
        players: {},
        apples: [],
        tickInterval: null,
        isGameOver: false,
        updateCallback: null // Сюда будем сохранять функцию обновления
    };
    rooms[roomId] = room;
    return room;
}

function spawnApple(room) {
    let valid = false;
    let attempts = 0;
    while (!valid && attempts < 100) {
        attempts++;
        const nx = Math.floor(Math.random() * COLS);
        const ny = Math.floor(Math.random() * ROWS);
        
        // Проверяем, что яблоко не на змейке и не на другом яблоке
        let onSnake = false;
        for (let pId in room.players) {
            if (room.players[pId].body.some(b => b.x === nx && b.y === ny)) {
                onSnake = true;
                break;
            }
        }
        
        if (!onSnake && !room.apples.some(a => a.x === nx && a.y === ny)) {
            valid = true;
            room.apples.push({ x: nx, y: ny, golden: Math.random() < 0.1 });
        }
    }
}

function startGame(room) {
    if (room.tickInterval) clearInterval(room.tickInterval);
    room.isGameOver = false;
    room.apples = [];
    spawnApple(room);

    // Инициализация игроков
    let index = 0;
    for (let id in room.players) {
        const p = room.players[id];
        p.snakeIndex = index;
        p.started = false;
        p.scores = 0;
        p.invulnTimer = 0;
        
        // Начальные позиции в зависимости от индекса
        const startY = Math.floor(ROWS / 4) * (index + 1);
        p.body = [
            {x: 3, y: startY},
            {x: 2, y: startY},
            {x: 1, y: startY}
        ];
        p.dir = {x: 1, y: 0};
        p.nextDir = {x: 1, y: 0};
        index++;
    }

    room.tickInterval = setInterval(() => {
        if (room.isGameOver) return;
        tick(room);
    }, TICK_RATE);
}

function tick(room) {
    let ateApple = false;

    // 1. Двигаем змеек
    for (let id in room.players) {
        const p = room.players[id];
        if (!p.started) continue;

        p.dir = p.nextDir;
        const head = { x: p.body[0].x + p.dir.x, y: p.body[0].y + p.dir.y };
        
        // Проверка стен
        if (head.x < 0 || head.x >= COLS || head.y < 0 || head.y >= ROWS) {
            if (p.invulnTimer > 0) {
                head.x = (head.x + COLS) % COLS;
                head.y = (head.y + ROWS) % ROWS;
            } else {
                endGame(room, id);
                return;
            }
        }
        
        p.body.unshift(head);
    }

    // 2. Проверка столкновений
    const allBodies = [];
    for (let id in room.players) {
        const p = room.players[id];
        if (p.started) {
            allBodies.push({ id, body: p.body });
        }
    }

    for (let i = 0; i < allBodies.length; i++) {
        const p1 = allBodies[i];
        const head = p1.body[0];
        const player = room.players[p1.id];

        if (player.invulnTimer > 0) continue;

        // Столкновение с собой (начиная с 4-го сегмента, чтобы не кусать шею)
        if (p1.body.slice(1).some(b => b.x === head.x && b.y === head.y)) {
            endGame(room, p1.id);
            return;
        }

        // Столкновение с другими
        for (let j = 0; j < allBodies.length; j++) {
            if (i === j) continue;
            const p2 = allBodies[j];
            if (p2.body.some(b => b.x === head.x && b.y === head.y)) {
                endGame(room, p1.id);
                return;
            }
        }
    }

    // 3. Логика яблок
    for (let id in room.players) {
        const p = room.players[id];
        if (!p.started) continue;
        const head = p.body[0];
        const appleIndex = room.apples.findIndex(a => a.x === head.x && a.y === head.y);
        
        if (appleIndex !== -1) {
            const apple = room.apples[appleIndex];
            if (apple.golden) {
                p.scores += 2;
                p.invulnTimer = 5000;
                // Добавляем сегмент для длины +2
                p.body.push({...p.body[p.body.length-1]});
            } else {
                p.scores += 1;
            }
            room.apples.splice(appleIndex, 1);
            ateApple = true;
            spawnApple(room);
        } else {
            p.body.pop(); // Убираем хвост
        }
    }

    // 4. Отправка состояния клиентам
    const state = {
        players: {},
        apples: room.apples
    };
    for (let id in room.players) {
        const p = room.players[id];
        state.players[p.snakeIndex] = {
            body: p.body,
            scores: p.scores,
            color: p.color,
            invulnTimer: p.invulnTimer
        };
    }
    io.to(room.id).emit('gameState', state);
}

function endGame(room, loserId) {
    room.isGameOver = true;
    clearInterval(room.tickInterval);
    io.to(room.id).emit('gameOver', { loserId });
}

io.on('connection', (socket) => {
    console.log('Подключился:', socket.id);

    socket.on('createRoom', (settings) => {
        const room = createRoom(socket.id);
        socket.join(room.id);
        room.players[socket.id] = {
            color: settings.color,
            name: 'Игрок 1'
        };
        socket.emit('roomCreated', room.id);
    });

    socket.on('joinRoom', ({ roomId, color }) => {
        const room = rooms[roomId];
        if (!room) return socket.emit('joinError', 'Комната не найдена');
        if (Object.keys(room.players).length >= 4) return socket.emit('joinError', 'Комната заполнена');
        
        socket.join(roomId);
        room.players[socket.id] = {
            color: color,
            name: 'Игрок ' + (Object.keys(room.players).length + 1)
        };
        io.to(roomId).emit('playerJoined', Object.values(room.players));
        
        // Если собралось 2 игрока, запускаем игру
        if (Object.keys(room.players).length >= 2) {
            startGame(room);
        }
    });

    socket.on('startMoving', ({ roomId, index, dir }) => {
        const room = rooms[roomId];
        if (!room) return;
        
        for (let id in room.players) {
            if (room.players[id].snakeIndex === index) {
                const p = room.players[id];
                p.started = true;
                if (!(p.dir.x === -dir.x && p.dir.y === -dir.y)) {
                    p.nextDir = dir;
                }
                break;
            }
        }
    });
});
const PORT = process.env.PORT || 8080;
server.listen(PORT, '0.0.0.0', () => console.log(`Сервер на порту ${PORT}`));

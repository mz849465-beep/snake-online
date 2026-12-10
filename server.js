const express = require('express');
const http = require('http');
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

// Настройка Socket.IO с разрешением CORS (для работы в облаке)
const io = new Server(server, {
    path: '/socket.io/',
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

// Сервер раздаёт файлы из корневой папки и папки public
app.use(express.static(__dirname));
app.use(express.static('public'));

// Хранилище для активных игровых комнат
const rooms = {};

io.on('connection', (socket) => {
    console.log('Игрок подключился:', socket.id);

    // Создание комнаты (Хост)
    socket.on('createRoom', (settings) => {
        // Генерируем случайный 6-значный ID для комнаты
        const roomId = Math.random().toString(36).substring(2, 8);
        socket.join(roomId);
        
        rooms[roomId] = {
            hostId: socket.id,
            players: {
                [socket.id]: {
                    id: socket.id,
                    snakeIndex: 0, // Индекс змейки (0 - хост)
                    settings: settings
                }
            }
        };
        
        // Отправляем создателю ID комнаты
        socket.emit('roomCreated', roomId);
        console.log(`Создано лобби: ${roomId}`);
    });

    // Подключение к комнате (Друг)
    socket.on('joinRoom', ({ roomId, playerColor }) => {
        const room = rooms[roomId];
        
        if (!room) {
            return socket.emit('joinError', 'Лобби с таким ID не найдено.');
        }
        
        // Проверка на лимит игроков (максимум 4)
        const playerCount = Object.keys(room.players).length;
        if (playerCount >= 4) {
            return socket.emit('joinError', 'Лобби заполнено (максимум 4 игрока).');
        }

        // Ищем свободный индекс для змейки (1, 2 или 3)
        let assignedIndex = 1;
        const usedIndices = Object.values(room.players).map(p => p.snakeIndex);
        while (usedIndices.includes(assignedIndex) && assignedIndex < 4) {
            assignedIndex++;
        }

        socket.join(roomId);
        room.players[socket.id] = {
            id: socket.id,
            snakeIndex: assignedIndex,
            color: playerColor || '#2196f3'
        };
        
        // Оповещаем всех в комнате о новом игроке
        io.to(roomId).emit('playerJoined', {
            players: Object.values(room.players)
        });
        
        console.log(`Игрок ${socket.id} подключился к комнате ${roomId}`);
    });

    // Пересылка движений
    socket.on('playerMove', ({ roomId, snakeIndex, direction }) => {
        // Отправляем всем в комнате, кроме отправителя
        socket.to(roomId).emit('opponentMoved', { snakeIndex, direction });
    });

    // Пересылка спавна яблок (если яблоко создал хост)
    socket.on('spawnApple', ({ roomId, apple }) => {
        socket.to(roomId).emit('serverSpawnApple', apple);
    });

    // Обработка отключения
    socket.on('disconnect', () => {
        console.log('Игрок отключился:', socket.id);
        for (const roomId in rooms) {
            if (rooms[roomId].players[socket.id]) {
                delete rooms[roomId].players[socket.id];
                
                // Если комната пуста, удаляем её
                if (Object.keys(rooms[roomId].players).length === 0) {
                    delete rooms[roomId];
                    console.log(`Лобби ${roomId} закрыто из-за отсутствия игроков.`);
                } else {
                    // Иначе сообщаем оставшимся
                    io.to(roomId).emit('playerLeft', {
                        players: Object.values(rooms[roomId].players)
                    });
                }
                break;
            }
        }
    });
});

// Railway автоматически задает порт через process.env.PORT
const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`Сервер запущен на порту ${PORT}`);
});

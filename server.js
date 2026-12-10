const express = require('express');
const http = require('http');
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Раздаем статические файлы (ваш index.html) из текущей папки
app.use(express.static('public'));

// Хранилище для лобби
const rooms = {};

io.on('connection', (socket) => {
    console.log('Игрок подключился:', socket.id);

    // Создание нового лобби (хост)
    socket.on('createRoom', (settings) => {
        const roomId = Math.random().toString(36).substring(2, 8); // Короткий ID
        socket.join(roomId);
        
        rooms[roomId] = {
            hostId: socket.id,
            players: {
                [socket.id]: {
                    id: socket.id,
                    snakeIndex: 0, // Индекс змейки в массиве на клиенте
                    settings: settings
                }
            }
        };
        
        socket.emit('roomCreated', roomId);
        console.log(`Лобби ${roomId} создано хостом ${socket.id}`);
    });

    // Подключение к существующему лобби
    socket.on('joinRoom', ({ roomId, playerColor }) => {
        const room = rooms[roomId];
        
        if (!room) {
            return socket.emit('joinError', 'Лобби не найдено.');
        }
        
        const playerCount = Object.keys(room.players).length;
        if (playerCount >= 4) {
            return socket.emit('joinError', 'Лобби заполнено (максимум 4 игрока).');
        }

        // Назначаем змейке индекс (0 уже занят хостом)
        let assignedIndex = 1;
        const usedIndices = Object.values(room.players).map(p => p.snakeIndex);
        while (usedIndices.includes(assignedIndex) && assignedIndex < 4) {
            assignedIndex++;
        }

        socket.join(roomId);
        room.players[socket.id] = {
            id: socket.id,
            snakeIndex: assignedIndex,
            color: playerColor
        };
        
        // Сообщаем всем в комнате, что игрок присоединился
        io.to(roomId).emit('playerJoined', {
            players: Object.values(room.players)
        });
        
        console.log(`Игрок ${socket.id} присоединился к лобби ${roomId} (индекс змейки: ${assignedIndex})`);
    });

    // Пересылка движений от игрока всем остальным в лобби
    socket.on('playerMove', ({ roomId, snakeIndex, direction }) => {
        // Отправляем всем в комнате, КРОМЕ отправителя
        socket.to(roomId).emit('opponentMoved', { snakeIndex, direction });
    });

    // Обработка отключения
    socket.on('disconnect', () => {
        console.log('Игрок отключился:', socket.id);
        // Находим и удаляем игрока из всех лобби
        for (const roomId in rooms) {
            if (rooms[roomId].players[socket.id]) {
                delete rooms[roomId].players[socket.id];
                // Если лобби пустое или хост ушел, удаляем его
                if (Object.keys(rooms[roomId].players).length === 0 || rooms[roomId].hostId === socket.id) {
                    delete rooms[roomId];
                    console.log(`Лобби ${roomId} закрыто.`);
                } else {
                    // Иначе сообщаем оставшимся, что игрок вышел
                    io.to(roomId).emit('playerLeft', { players: Object.values(rooms[roomId].players) });
                }
                break;
            }
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`Сервер запущен на порту ${PORT}`);
});

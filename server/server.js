const http = require('http');
const dotenv = require('dotenv');

dotenv.config();

const app = require('./app');
const connectDB = require('./config/db');
const { initMatchWebSocket } = require('./sockets/matchSocket');
const {
  DEMO_MATCH_ID,
  ensureDemoMatch,
  startSimulator,
} = require('./services/simulator');

const PORT = process.env.PORT || 5000;
const SIMULATOR_INTERVAL_MS = Number(process.env.SIMULATOR_INTERVAL_MS) || 3000;

const server = http.createServer(app);
initMatchWebSocket(server);

const startServer = async () => {
  try {
    await connectDB();
    await ensureDemoMatch();
    startSimulator(DEMO_MATCH_ID, SIMULATOR_INTERVAL_MS);

    server.listen(PORT, () => {
      console.log(
        `Server running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`
      );
      console.log(`WebSocket endpoint ready at ws://localhost:${PORT}/ws`);
    });
  } catch (error) {
    console.error(`Failed to start server: ${error.message}`);
    process.exit(1);
  }
};

startServer();

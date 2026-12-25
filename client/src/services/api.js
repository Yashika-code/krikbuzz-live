import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('krikbuzz_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Auth endpoints
export const registerUser = async (payload) => {
  const { data } = await api.post('/auth/signup', payload);
  return data;
};

export const loginUser = async (payload) => {
  const { data } = await api.post('/auth/login', payload);
  return data;
};

export const fetchCurrentUser = async () => {
  const { data } = await api.get('/auth/me');
  return data;
};

// Match endpoints
export const fetchMatches = async () => {
  const { data } = await api.get('/matches');
  return data;
};

export const fetchMatchBalls = async (matchId, since = 0) => {
  const { data } = await api.get(`/matches/${matchId}/balls`, {
    params: { since },
  });
  return data;
};

export const fetchLeaderboard = async (matchId) => {
  const { data } = await api.get(`/matches/${matchId}/leaderboard`);
  return data;
};

export const submitPredictionApi = async (matchId, payload) => {
  const { data } = await api.post(`/matches/${matchId}/predictions`, payload);
  return data;
};

export const sendChatMessageApi = async (matchId, text) => {
  const { data } = await api.post(`/matches/${matchId}/chat`, { text });
  return data;
};

export const askMatchApi = async (matchId, question) => {
  const { data } = await api.post(`/matches/${matchId}/ask`, { question });
  return data;
};

export default api;

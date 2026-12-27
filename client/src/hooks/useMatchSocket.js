import { useCallback, useEffect, useRef, useState } from 'react';

const RECONNECT_DELAY_MS = 2500;
const MAX_RECONNECT_DELAY_MS = 15000;

const buildWsUrl = (matchId, since) => {
  const explicit = import.meta.env.VITE_WS_URL;
  if (explicit) {
    return `${explicit}?matchId=${encodeURIComponent(matchId)}&since=${since}`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
};

/**
 * Reusable raw WebSocket hook with:
 * - Sequence tracking (`since=<lastSeq>`)
 * - Duplicate ball prevention
 * - Automatic exponential reconnect with missed-ball replay
 * - Real-time handling for `ball`, `leaderboard`, and `chat` events
 */
export const useMatchSocket = (matchId) => {
  const [status, setStatus] = useState('connecting'); // connecting | connected | disconnected
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [lastSeq, setLastSeq] = useState(0);

  const lastSeqRef = useRef(0);
  const seenSeqsRef = useRef(new Set());
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const retryDelayRef = useRef(RECONNECT_DELAY_MS);
  const unmountedRef = useRef(false);

  const seedInitialBalls = useCallback((initialBalls) => {
    if (!Array.isArray(initialBalls) || initialBalls.length === 0) return;

    const fresh = [];
    for (const ball of initialBalls) {
      if (typeof ball.seq === 'number' && !seenSeqsRef.current.has(ball.seq)) {
        seenSeqsRef.current.add(ball.seq);
        fresh.push(ball);
        if (ball.seq > lastSeqRef.current) {
          lastSeqRef.current = ball.seq;
        }
      }
    }

    if (fresh.length > 0) {
      fresh.sort((a, b) => a.seq - b.seq);
      setBalls((prev) => {
        const merged = [...prev, ...fresh];
        merged.sort((a, b) => a.seq - b.seq);
        return merged;
      });
      setLastSeq(lastSeqRef.current);
    }
  }, []);

  useEffect(() => {
    if (!matchId) return;
    unmountedRef.current = false;

    const connect = () => {
      if (unmountedRef.current) return;
      setStatus('connecting');

      const ws = new WebSocket(buildWsUrl(matchId, lastSeqRef.current));
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current) return;
        setStatus('connected');
        retryDelayRef.current = RECONNECT_DELAY_MS;
      };

      ws.onmessage = (event) => {
        if (unmountedRef.current) return;
        let payload;
        try {
          payload = JSON.parse(event.data);
        } catch {
          return;
        }

        if (payload.type === 'reset') {
          seenSeqsRef.current.clear();
          lastSeqRef.current = 0;
          setLastSeq(0);
          setBalls([]);
          setLeaderboard(null);
        } else if (payload.type === 'ball') {
          const seq = payload.seq;
          if (typeof seq !== 'number' || seenSeqsRef.current.has(seq)) return;

          seenSeqsRef.current.add(seq);
          if (seq > lastSeqRef.current) {
            lastSeqRef.current = seq;
            setLastSeq(seq);
          }

          setBalls((prev) => [...prev, payload]);
        } else if (payload.type === 'leaderboard') {
          setLeaderboard(payload.leaderboard || []);
        } else if (payload.type === 'chat' && payload.message) {
          setChatMessages((prev) => {
            const exists = prev.some(
              (m) => m.id && payload.message.id && m.id === payload.message.id
            );
            if (exists) return prev;
            return [...prev, payload.message];
          });
        }
      };

      ws.onclose = () => {
        if (unmountedRef.current) return;
        setStatus('disconnected');
        const delay = retryDelayRef.current;
        retryDelayRef.current = Math.min(delay * 1.5, MAX_RECONNECT_DELAY_MS);
        reconnectTimerRef.current = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      unmountedRef.current = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [matchId]);

  return {
    status,
    balls,
    lastSeq,
    leaderboard,
    chatMessages,
    seedInitialBalls,
  };
};

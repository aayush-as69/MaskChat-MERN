import { io } from 'socket.io-client';

// One app-wide socket. It connects lazily (Conversations) and is disconnected on logout.
export const socket = io(import.meta.env.VITE_API_URL || 'http://localhost:4000', { withCredentials: true, autoConnect: false });

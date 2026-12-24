import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { SharedView } from './Summary';
import './styles.css';

const shared = location.pathname.match(/^\/s\/([0-9a-f]{64})$/);
createRoot(document.getElementById('root')!).render(<StrictMode>{shared ? <SharedView token={shared[1]} /> : <App />}</StrictMode>);

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { currentWindowLabel } from './platform/desktop';
import { PersonalTodoWindow } from './views/PersonalTodoWindow';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {currentWindowLabel() === 'todo' ? <PersonalTodoWindow /> : <App />}
  </StrictMode>,
);

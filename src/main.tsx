import '@fontsource-variable/manrope';
import '@fontsource-variable/unbounded';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { gameStore } from './game/store';
import './index.css';

// Гидратация выполняется один раз до первого рендера: стор сразу знает,
// есть ли сохранение, и не мигает пустым состоянием.
gameStore.getState().hydrate();

const container = document.getElementById('root');
if (!container) {
  throw new Error('Не найден корневой элемент #root');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

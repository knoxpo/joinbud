import '@joinbud/forms/ui/styles.css';
import { preloadFormWidgets } from '@joinbud/forms/ui';
import { createRoot } from 'react-dom/client';
import { App, driver } from './app.js';

window.choicesFixture = driver;
const root = document.getElementById('app');
if (!root) throw new Error('Missing fixture root');
// The tests drive every widget at once; load them all so no step meets a placeholder.
await preloadFormWidgets();
createRoot(root).render(<App />);

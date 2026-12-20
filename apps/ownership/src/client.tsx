import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Feature, probe } from './feature';

const firstLog = probe();
const secondLog = probe();
function mount(id: string, log: ReturnType<typeof probe>) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing root ${id}`);
  const root = createRoot(element);
  root.render(
    <StrictMode>
      <Feature log={log} />
    </StrictMode>,
  );
  return root;
}
const firstRoot = mount('first', firstLog);
mount('second', secondLog);
Object.assign(window, {
  joinbudFixture: { firstLog, secondLog, unmountFirst: () => firstRoot.unmount() },
});

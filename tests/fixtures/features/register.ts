// Runs when it is imported, whatever the features decide.
(globalThis as { registered?: string }).registered = 'side-effect:register';

export {};

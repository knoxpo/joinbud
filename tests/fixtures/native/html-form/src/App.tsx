import { useState } from 'react';
import './theme.css';

const plans = ['Starter', 'Team', 'Enterprise'];

export default function App() {
  const [name, setName] = useState('');
  const [plan, setPlan] = useState('Team');
  const [agree, setAgree] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);

  return (
    <main className="p-4">
      <h1>Sign up</h1>
      <p>
        Fill in the form, then <strong>save</strong>. Read the{' '}
        <a href="https://joinbud.knoxpo.com">docs</a>.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (agree && name) setSaved((list) => [...list, `${name} (${plan})`]);
        }}
      >
        <label htmlFor="name">Name</label>
        <input
          id="name"
          placeholder="Ada Lovelace"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <label htmlFor="plan">Plan</label>
        <select id="plan" value={plan} onChange={(e) => setPlan(e.target.value)}>
          {plans.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <label>
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I
          agree
        </label>
        <button type="submit" disabled={!agree}>
          Save
        </button>
      </form>
      <h2>Saved</h2>
      {saved.length === 0 ? (
        <p>Nothing yet.</p>
      ) : (
        <ul>
          {saved.map((entry) => (
            <li key={entry}>{entry}</li>
          ))}
        </ul>
      )}
      <table>
        <thead>
          <tr>
            <th>Plan</th>
            <th>Seats</th>
          </tr>
        </thead>
        <tbody>
          {plans.map((option, index) => (
            <tr key={option}>
              <td>{option}</td>
              <td>{(index + 1) * 5}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}

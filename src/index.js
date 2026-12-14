/* Isolated verification entry point. Never merge this file into master. */
import React, { useCallback, useState } from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import Taikai from './Taikai';

const stage = 'https://ykgrrfxinaxhdrcchqfx.supabase.co';
const members = ['りょう','検証選手2','検証選手3','検証選手4','検証選手5','検証選手6','検証選手7','検証選手8']
  .map((name, i) => ({id:i+1,name}));
const Av = ({id}) => <span aria-hidden="true">{id ? '●' : ''}</span>;

function Verification() {
  const [message, setMessage] = useState(null);
  const showToast = useCallback((type, text) => setMessage({ type, text }), []);
  return <main style={{maxWidth:920,margin:'0 auto',padding:12}}>
    <header>検証専用。架空の対局データを使用しています。</header>
    {message && <div role={message.type==='error'?'alert':'status'}>{message.text}</div>}
    <Taikai members={members} Av={Av} showToast={showToast} />
  </main>;
}

const root = ReactDOM.createRoot(document.getElementById('root'));
if (process.env.REACT_APP_SUPABASE_URL === stage) {
  localStorage.setItem('tleague_taikai_mute','1');
  localStorage.setItem('tleague_taikai_self','1');
  root.render(<Verification />);
} else {
  root.render(<p>検証専用データベースが設定されていないため停止しました。</p>);
}

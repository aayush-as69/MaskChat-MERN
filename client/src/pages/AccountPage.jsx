import React, { useState } from 'react';
import { askUser } from '../dialog.js';
import { api } from '../api';
import { PageHeading, Notice } from '../ui.jsx';

export function AccountPage({ onDeleted }) {
  const [current,setCurrent]=useState(''),[next,setNext]=useState(''),[delPw,setDelPw]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const change=async(e)=>{e.preventDefault();setError('');setNotice('');try{await api.post('/api/v1/auth/change-password',{currentPassword:current,newPassword:next});setCurrent('');setNext('');setNotice('Password changed. Other devices have been signed out.');}catch(err){setError(err.message);}};
  const exportData=async()=>{setError('');try{const {data}=await api.get('/api/v1/account/export',{responseType:'blob'});const url=URL.createObjectURL(data);const a=document.createElement('a');a.href=url;a.download='maskchat-export.json';a.click();URL.revokeObjectURL(url);}catch(err){setError(err.message);}};
  const del=async(e)=>{e.preventDefault();if(!await askUser({title:'Delete your account?',message:'This is permanent and cannot be undone.',confirmLabel:'Delete account',danger:true}))return;setError('');try{await api.delete('/api/v1/account',{data:{password:delPw}});onDeleted();}catch(err){setError(err.message);}};
  return <><PageHeading eyebrow="YOUR DATA" title="Account & privacy." subtitle="Change your password, download your data, or delete your account."/>{error&&<Notice kind="error">{error}</Notice>}{notice&&<Notice kind="success">{notice}</Notice>}
    <div className="mentor-application-layout"><form className="panel application-status" onSubmit={change}><h3>Change password</h3><label>Current password<input type="password" value={current} onChange={e=>setCurrent(e.target.value)} autoComplete="current-password" required/></label><label>New password (10+ characters)<input type="password" value={next} onChange={e=>setNext(e.target.value)} minLength={10} autoComplete="new-password" required/></label><button className="btn btn-primary">Change password</button></form>
    <section className="panel recommendation-info"><h3>Download your data</h3><p className="muted">A JSON export of your profile, messages, forum posts and sessions.</p><button className="btn btn-outline" onClick={exportData}>Download export</button></section></div>
    <form className="panel application-status" onSubmit={del}><h3>Delete account</h3><p className="muted">Your alias is replaced with “Deleted user”, personal data is erased, and open sessions are cancelled.</p><label>Confirm with your password<input type="password" value={delPw} onChange={e=>setDelPw(e.target.value)} required/></label><button className="btn btn-quiet">Delete my account</button></form></>;
}

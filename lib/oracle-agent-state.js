'use strict';
const crypto = require('node:crypto');
const oracledb = require('oracledb');
function hash(session) { return crypto.createHash('sha256').update(session).digest('hex'); }
async function load(pool, owner, session) {
  const c = await pool.getConnection();
  try {
    const r = await c.execute('SELECT JSON_SERIALIZE(state_doc RETURNING CLOB) AS STATE_DOC, revision FROM agent_shared_states WHERE owner_id=:owner AND session_hash=:hash', {owner, hash:hash(session)}, {fetchInfo:{STATE_DOC:{type:oracledb.STRING}}});
    if (!r.rows.length) return { state:null, revision:0 };
    return { state:JSON.parse(r.rows[0][0]), revision:r.rows[0][1] };
  } finally { await c.close(); }
}
async function save(pool, owner, session, state, revision) {
  const c=await pool.getConnection(), params={owner,hash:hash(session),doc:JSON.stringify(state)};
  try {
    if (!revision) {
      try { await c.execute('INSERT INTO agent_shared_states (owner_id, session_hash, state_doc, revision) VALUES (:owner,:hash,JSON(:doc),1)',params,{autoCommit:true}); }
      catch(e) { if (e.errorNum===1 || e.code==='ORA-00001') throw new Error('Estado alterado por outra execução'); throw e; }
    } else {
      const r=await c.execute('UPDATE agent_shared_states SET state_doc=JSON(:doc),revision=revision+1,updated_at=SYSTIMESTAMP WHERE owner_id=:owner AND session_hash=:hash AND revision=:revision',{...params,revision},{autoCommit:true});
      if (r.rowsAffected!==1) throw new Error('Estado alterado por outra execução');
    }
    return revision+1;
  } finally { await c.close(); }
}
module.exports={load,save};

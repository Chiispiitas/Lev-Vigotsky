import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, pbkdf2Sync} from 'node:crypto';
import {dispatch} from '../src/service.mjs';

function setup() {
  const data = new Map();
  const table = name => { if (!data.has(name)) data.set(name, new Map()); return data.get(name); };
  const db = {
    async get(t,k) { return structuredClone(table(t).get(k)); },
    async insert(t,r) { if (table(t).has(r._id)) throw Error('duplicate'); table(t).set(r._id, structuredClone(r)); },
    async remove(t,k) { table(t).delete(k); },
    async list(t,filter,sort,limit,offset=0) {
      const all = [...table(t).values()].filter(r=>Object.entries(filter).every(([key,v])=>{
        if (typeof v !== 'object') return r[key] === v;
        return Object.entries(v).every(([op,n]) => op === '$gt' ? r[key]>n : op === '$lt' ? r[key]<n : r[key]<=n);
      }));
      const {fieldName,order} = sort[0];
      all.sort((a,b)=>(a[fieldName] < b[fieldName] ? -1 : a[fieldName] > b[fieldName] ? 1 : 0) * (order==='ASC' ? 1 : -1));
      return structuredClone(all.slice(offset,offset+limit));
    }
  };
  const password = 'non-production-password';
  const login = async (identifier,role) => {
    const id = createHash('sha256').update('lv-account:'+identifier).digest('hex').slice(0,32);
    await db.insert('AccountingAccess',{_id:id, role, title:role, companyId:role==='teacher'?'second':'first', salt:'ab'.repeat(24),
      verifier:pbkdf2Sync(password,Buffer.from('ab'.repeat(24),'hex'),100000,32,'sha256').toString('hex')});
    return dispatch(db,{action:'login',identifier,password},null,1000);
  };
  return {db,login};
}

test('account isolation, duplicate command recovery, conflicting writers, revocation and expiry',async()=>{
  const {db,login}=setup();
  await db.insert('AccountingCompanies',{_id:'first',title:'Primera',profile:{name:'Primera'}});
  await db.insert('AccountingCompanies',{_id:'second',title:'Segunda',profile:{name:'Segunda'}});
  const student=await login('0000000001','student'), teacher=await login('0000000000001','teacher');
  assert.deepEqual(student.companies.map(c=>c.id),['first']); assert.equal(teacher.companies.length,2);
  const call=(token,body)=>dispatch(db,body,token,1000);
  await assert.rejects(call(student.token,{action:'load',companyId:'second'}),{status:403});
  const op=(id,name,revision=0)=>({action:'save',revision,companyId:'first',command:{id,type:'profile',data:{name}}});
  await assert.rejects(call(teacher.token,op('id','X')),{status:403});
  await assert.rejects(call(teacher.token,{action:'sriSubmit',companyId:'first',documentId:'missing',environment:'1'}),{status:403});
  await assert.rejects(call(student.token,{action:'sriReceipt',companyId:'second',documentId:'missing',environment:'1'}),{status:403});
  assert.equal((await call(teacher.token,{...op('demostracion','Empresa docente'),companyId:'second'})).revision,1);
  const first=op('a','Empresa Uno'), second=op('b','Empresa Dos');
  const concurrent=await Promise.allSettled([call(student.token,first),call(student.token,second)]);
  const winner=concurrent[0].status==='fulfilled' ? first : second;
  assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(concurrent.find(r=>r.status==='rejected').reason.status,409);
  assert.equal((await call(student.token,winner)).revision,1);
  await assert.rejects(call(student.token,op(winner.command.id,'Nombre diferente')),{status:409});
  assert.equal((await call(teacher.token,{action:'load',companyId:'first'})).company.profile.name,winner.command.data.name);
  await assert.rejects(dispatch(db,{action:'restore'},student.token,1000+8*60*60*1000),{status:401});
  await call(student.token,{action:'logout'});
  await assert.rejects(call(student.token,{action:'restore'}),{status:401});
});

test('incorrect login attempts share a bounded time window for unknown identifiers', async()=>{
  const {db}=setup();
  for(let i=0;i<8;i++) await assert.rejects(dispatch(db,{action:'login',identifier:'0000000000',password:'no'},null,1000),{status:401});
  await assert.rejects(dispatch(db,{action:'login',identifier:'0000000000',password:'no'},null,1000),{status:429});
});

test('student ID sign-in cannot open a teacher account', async()=>{
  const {db,login}=setup();
  await login('0000000001','student');
  await login('0000000002','teacher');
  const signIn=(identifier,role,password)=>dispatch(db,{action:'login',identifier,role,password},null,1000);
  assert.equal((await signIn('0000000001','student')).user.role,'student');
  await assert.rejects(signIn('0000000002','student'),{status:401});
  await assert.rejects(signIn('0000000002','teacher'),{status:401});
  await assert.rejects(signIn('0000000001','teacher','non-production-password'),{status:401});
  assert.equal((await signIn('0000000002','teacher','non-production-password')).user.role,'teacher');
});

test('el historial respeta el acceso a la empresa y conserva el corte entre páginas',async()=>{
  const {db,login}=setup();
  for(const id of ['first','second'])await db.insert('AccountingCompanies',{_id:id,title:id,profile:{name:id}});
  const student=await login('0000000001','student'),teacher=await login('0000000000001','teacher');
  const read=(token,extra={})=>dispatch(db,{action:'ledgerEvents',companyId:'first',...extra},token,1000);
  const write=i=>dispatch(db,{action:'save',revision:i-1,companyId:'first',command:{type:'profile',id:'row'+i,data:{name:'Perfil '+i}}},student.token,1000);
  assert.equal((await read(student.token)).revision,0);
  for(let i=1;i<=18;i++)await write(i);
  const first=await read(teacher.token);
  assert.equal(first.revision,18);assert.equal(first.events.length,16);
  assert.deepEqual(Object.keys(first.events[0]).sort(),['command','postedAt','revision']);
  await write(19);
  const last=await read(teacher.token,{after:16,through:18});
  assert.deepEqual(last.events.map(r=>r.revision),[17,18]);
  assert.equal(last.profile.name,'first');
  await assert.rejects(read(student.token,{companyId:'second'}),{status:403});
  await assert.rejects(read(student.token,{after:-1}),{status:400});
});

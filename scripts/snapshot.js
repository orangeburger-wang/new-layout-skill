// lceda-pro invoke --code-file 执行。仅读取当前已打开且已关联的 PCB。
const current = () => eda.dmt_SelectControl.getCurrentDocumentInfo();
const doc = await current();
const boards = await eda.dmt_Board.getAllBoardsInfo();
let board = boards.find(b => b.pcb?.uuid === doc?.uuid);
const target=typeof __CLI__==='undefined'?null:__CLI__.args;
if(target?.candidatePcb){
  const source=boards.find(b=>b.pcb?.uuid===target.sourcePcb&&b.schematic?.uuid===target.sourceSch);
  const list=await eda.dmt_Pcb.getAllPcbsInfo();
  if(board||!source||!target.sourceSch||!target.sourcePcb||!target.project||doc?.parentProjectUuid!==target.project||
     doc.uuid!==target.candidatePcb||!list.some(p=>p.uuid===doc.uuid&&p.parentProjectUuid===target.project&&!p.parentBoardName))
    throw Error('隔离候选与指定工程、源板或原理图身份不符');
  board={name:'unbound candidate',pcb:{uuid:doc.uuid},sourcePcb:source.pcb.uuid,sourceSch:source.schematic.uuid};
}
if (!doc?.parentProjectUuid || !board?.pcb?.uuid) throw Error('请切到目标工程的 PCB 标签后再读取');
const raw = await eda.sys_FileManager.getDocumentSource();
// 4.1.126 may refresh export metadata between reads. Match the payload literally.
function stable(source) {
  const i=source.indexOf('\n'), j=source.indexOf('||');
  if (i<1 || j<1 || j>=i || JSON.parse(source.slice(0,j)).type!=='DOCHEAD')
    throw Error('无法识别文档头');
  const head=JSON.parse(source.slice(j+2,i).trim().replace(/\|+$/,''));
  if(head.docType!=='PCB'||head.uuid!==doc.uuid)throw Error('板身份不一致');
  for (const k of ['client','updateTime','version']) delete head[k];
  return source.slice(0,j+2)+JSON.stringify(head)+source.slice(i);
}
const geo = [];
for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
  const id = c.getState_PrimitiveId();
  const pins = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id);
  const pads = await Promise.all(pins.map(async p => ({
    id:p.getState_PrimitiveId(), pin:p.getState_PadNumber(), net:p.getState_Net(),
    x:p.getState_X(), y:p.getState_Y(), layer:p.getState_Layer(), rotation:p.getState_Rotation(),
    shape:p.getState_Pad(), hole:p.getState_Hole(),
    box:await eda.pcb_Primitive.getPrimitivesBBox([p.getState_PrimitiveId()])
  })));
  geo.push({id,ref:c.getState_Designator(),uid:c.getState_UniqueId(),layer:c.getState_Layer(),
    x:c.getState_X(),y:c.getState_Y(),rotation:c.getState_Rotation(),lock:c.getState_PrimitiveLock(),
    box:await eda.pcb_Primitive.getPrimitivesBBox([id]),pads});
}
const stack = await eda.pcb_Layer.getStackup();
const rats = await eda.pcb_Document.getRatlines({limit:150});
const drc = await eda.pcb_Drc.checkDetailed({includeGroups:true});
const silk=[];
for(const a of await eda.pcb_PrimitiveAttribute.getAll()){
  if(a.getState_Key()!=='Designator')continue;
  const id=a.getState_PrimitiveId(),visible=a.getState_ValueVisible();
  silk.push({id,ref:a.getState_Value(),visible,layer:a.getState_Layer(),angle:a.getState_Rotation(),
    box:visible?await eda.pcb_Primitive.getPrimitivesBBox([id]):null});
}
const end = await current();
if (end?.uuid !== doc.uuid || end.parentProjectUuid !== doc.parentProjectUuid ||
    !raw || stable(raw) !== stable(await eda.sys_FileManager.getDocumentSource()))
  throw Error('采样期间文档或内容变化，排除并发编辑或重铺后再采集');
return {project:doc.parentProjectUuid,board:board.name,pcb:doc.uuid,schId:board.schematic?.uuid,
  sourcePcb:board.sourcePcb,sourceSch:board.sourceSch,raw,geo,silk,stack,rats,drc};

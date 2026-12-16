// Official lceda-pro invoke code-file. Read the active schematic page only.
const expected=__CLI__.args;
if(!expected?.project||!expected.schematic||!expected.page||!expected.pcb)throw Error('传入 project、schematic、page、pcb 四个 UUID');
const current=()=>eda.dmt_SelectControl.getCurrentDocumentInfo();
const matches=d=>d?.parentProjectUuid===expected.project&&d?.uuid===expected.page;
if(!matches(await current()))throw Error('请先选择正确的原理图页');
const b=(await eda.dmt_Board.getAllBoardsInfo()).find(t=>t.pcb?.uuid===expected.pcb&&
 t.schematic?.uuid===expected.schematic&&t.schematic?.page?.some(p=>p.uuid===expected.page));
if(!b)throw Error('目标板、PCB 与原理图未匹配');
const data=JSON.parse(await eda.sch_Netlist.getNetlist('JLCEDA'));
if(data.projectId!==expected.project||!data.version||!Object.keys(data.components||{}).length||!matches(await current()))throw Error('网表为空、身份有误或页面发生变化');
return { ...data, source:{project:expected.project,board:b.uuid,pcb:expected.pcb,schematic:expected.schematic,page:expected.page} };

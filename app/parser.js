"use strict";
let MAIN='main.tex',BIB='references.bib',HI='highlights.txt';
function trimRange(s,a,b){
 while(a<b&&/\s/.test(s[a]))a++;
 while(b>a&&/\s/.test(s[b-1]))b--;
 return {a,b,text:s.slice(a,b)}
}
function braces(s,start){
 let a=s.indexOf('{',start);
 if(a<0)return null;
 for(let j=a+1,level=1;j<s.length;j++){
  if(s[j]==='\\'){j++;continue}
  if(s[j]==='%'){const nl=s.indexOf('\n',j);if(nl<0)break;j=nl;continue}
  if(s[j]==='{')level++;
  if(s[j]==='}'&&--level===0)return {a:a+1,b:j,text:s.slice(a+1,j)};
 }
 return null
}
function command(s,cmd){
 let i=s.indexOf('\\'+cmd);
 return i<0?null:braces(s,i+cmd.length+1)
}
function args(s,start,n){
 let arr=[];
 for(let j=0;j<n;j++){
  const a=braces(s,start);
  if(!a)return [];
  arr.push(a);start=a.b+1
 }
 return arr
}
function figureInfo(s){
 if(s.startsWith('\\realfigure')){
  const [file,ht,cap,key]=args(s,0,4);
  return file?{file,cap:trimRange(s,cap.a,cap.b),key:'fig:'+key.text,path:'original/'+file.text,real:true}:{}
 }
 const file=command(s,'includegraphics'),cap=command(s,'caption');
 return {file,cap,path:file?.text,key:command(s,'label')?.text}
}
function dataGrid(s,cols=null){
 const head=cols;
 const first=s.indexOf('\\midrule'),end=s.indexOf('\\bottomrule');
 if(!head||first<0||end<first){
  const m=/\\begin\{tabular\}\{[lrc| ]+\}/.exec(s),e=s.indexOf('\\end{tabular}');
  if(!m||e<m.index||/\\(?:multicolumn|multirow|cmidrule)/.test(s))return null;
  const matrix=[];let pos=m.index+m[0].length;
  for(const row of s.slice(pos,e).split('\\\\').slice(0,-1)){
   const skip=row.match(/^(?:\s|\\(?:hline|toprule|midrule|bottomrule))*/)[0].length;
   let a=pos+skip;
   const cells=row.slice(skip).split(/(?<!\\)&/).map(c=>{let t=trimRange(s,a,a+c.length);a+=c.length+1;return t});
   if(matrix.length&&matrix[0].length!==cells.length)return null;
   matrix.push(cells);pos+=row.length+2
  }
  return matrix.length>1?{head:matrix[0].map(c=>c.text),rows:matrix.slice(1)}:null
 }
 let rows=[],pos=first+8;
 for(const line of s.slice(pos,end).split('\n')){
  const base=pos;pos+=line.length+1;
  if(!line.trim()||line.trim()==='\\midrule')continue;
  const tail=line.lastIndexOf('\\\\');
  if(tail<0||line.slice(tail+2).trim())return null;
  const cells=line.slice(0,tail).split(/(?<!\\)&/);
  if(cells.length!==head.length)return null;
  let p=base;
  rows.push(cells.map(c=>{
   let a=p;p+=c.length+1;let t=trimRange(s,a,a+c.length);
   const bold=t.text.startsWith('\\textbf{');
   if(bold||t.text.startsWith('\\multirow{')){
    let t1=args(t.text,0,bold?1:3).at(-1);
    if(t1)t=trimRange(s,t.a+t1.a,t.a+t1.b)
   }
   if(t.text.startsWith('$')&&t.text.endsWith('$'))t=trimRange(s,t.a+1,t.b-1);
   return {...t,bold,locked:!c.trim()}
  }))
 }
 return rows.length?{head,rows}:null
}
function scan(files){
 let sections=[],current=null,counter={},all=[],top=[];
 function section(id,cn,title,level=0){
  current={id,cn,title,level,blocks:[]};sections.push(current);return current
 }
 function add(file,start,end,kind,name,extra={}){
  let range=trimRange(files[file],start,end);
  if(!range.text)return;
  let key=kind+':'+(counter[kind]=(counter[kind]||0)+1);
  let line=files[file].slice(0,range.a).split('\n').length;
  let b={file,kind,name,key,sec:current.id,line,raw:range.text,initial:range.text,start:range.a,end:range.b,...extra};
  current.blocks.push(b);all.push(b);
  return b
 }
 const s=files[MAIN], doc=s.indexOf('\\begin{document}'),first=s.search(/^[ \t]*\\title\s*(?:\[[^\]]*\])?\{/m);
 section('front','题名与摘要','Title & abstract');
 if(first>=0&&(doc>first||(doc>=0&&!/\\(?:chapter|section)\b/.test(s.slice(doc,first))))){
  const title=command(s.slice(first),'title');
  if(title)add(MAIN,first,first+title.b+1,'title','论文题名');
  const i=s.indexOf('\\author{',first),a=i>=0?braces(s,i):null;
  if(a)add(MAIN,i,a.b+1,'author','作者与单位');
 }
 const abs=s.indexOf('\\begin{abstract}'),absEnd=s.indexOf('\\end{abstract}',abs);
 if(abs>=0&&absEnd>abs)add(MAIN,abs,absEnd+14,'abstract','摘要');
 const kw=s.indexOf('{\\small\\noindent\\textbf{Keywords:}');
 if(kw>=0){
  const e=braces(s,kw);
  if(e)add(MAIN,kw,e.b+1,'keywords','关键词')
 }
 let matches=[...s.matchAll(/^[ \t]*\\(chapter\*?|section\*?|subsection\*?|subsubsection\*?)\s*(?:\[[^\]]*\])?\{/gm)].filter(m=>m.index>doc);
 const hasChapters=matches.some(m=>m[1].startsWith('chapter'));
 const nums=[0,0,0,0];
 const last=s.indexOf('\\end{document}');
 function scanBody(from,to,source=MAIN){
  let body=files[source].slice(from,to),i=0;
  const isSpecial=/^(?:\\(?:begin\{(?:figure\*?|table\*?|equation\*?|align\*?|enumerate)\}|end\{enumerate\}|realfigure\{|item\b|label\{|input\b|include\b|bibliography\b|bibliographystyle\b|printbibliography\b|end\{document\})|%)/;
  const nextline=x=>{let p=body.indexOf('\n',x);return p===-1?body.length:p+1};
  while(i<body.length){
   let j=nextline(i),line=body.slice(i,j).trim();
   if(!line||line.startsWith('%')||/^\\label\{[^}]+\}$/.test(line)||/^\\(?:begin|end)\{enumerate\}/.test(line)){i=j;continue}
   let start=i,kind='para',name='',extra={},env=line.match(/^\\begin\{(figure\*?|table\*?|equation\*?|align\*?)\}/);
   if(env){
    const close='\\end{'+env[1]+'}',k=body.indexOf(close,i+env[0].length);
    if(k<0){kind='code';name='未闭合的环境';j=body.length}
    else{j=k+close.length;kind=env[1].replace('*','').replace('align','equation')}
   }else if(/^\\(?:input\b|include\b|bibliography\b|bibliographystyle\b|printbibliography\b|end\{document\}|begin\{document\}|documentclass\b)/.test(line)){
    kind='code';name='LaTeX';
   }else if(line.startsWith('\\realfigure{')){
    let a=args(body,i,4);
    if(a.length===4){j=a[3].b+1;kind='figure'}else{kind='code';name='图件源文'}
   }else{
    if(/^\\item\b/.test(line))kind='item';
    while(j<body.length){
     let t=nextline(j),l=body.slice(j,t).trim();
     if(!l||isSpecial.test(l))break;
     j=t
    }
   }
   const raw=body.slice(start,j).trim(),no=(counter[kind]||0)+1;
   if(kind==='table'||kind==='equation'||kind==='figure'){
    extra.label=kind==='figure'?figureInfo(raw).key:command(raw,'label')?.text;
    extra.num=no;
    name=(kind==='equation'?'公式 ':kind==='figure'?'图 ':'表 ')+no;
    if(kind==='figure')extra.image=figureInfo(raw).path
   }else if(kind==='para')name='段落 '+String(1+current.blocks.filter(b=>b.kind==='para').length).padStart(2,'0');
   else if(kind==='item')name='条目 '+no;
   add(source,from+start,from+j,kind,name,extra);i=j;
  }
 }
 if(doc>=0){
  const start=Math.max(doc+16,absEnd>doc?absEnd+14:0,...current.blocks.map(x=>x.end));
  const finish=matches[0]?.index??(last>0?last:s.length);
  let a=start;
  const prefix=s.slice(a,finish).match(/^(?:\s|\\maketitle\b)*/);
  a+=prefix?.[0].length||0;
  if(a<finish||!matches.length){
    section('body','正文','Main text');current.at=a;scanBody(a,finish)
  }
 }
 matches.forEach((m,i)=>{
  let t=braces(s,m.index);if(!t)return;
  const title=t.text;
  {
   const lev=Math.max(0,['chapter','section','subsection','subsubsection'].indexOf(m[1].replace('*',''))-(hasChapters?0:1));
   nums[lev]++;nums.fill(0,lev+1);
   const id=m[1].includes('*')?'unnumbered'+i:nums.slice(0,lev+1).join('.');
   section(id,title||'未命名章节','',lev)
  }
  add(MAIN,m.index,t.b+1,'heading',m[1]==='section*'?title:'章节标题',{label:s.slice(t.b+1,t.b+160).match(/^\s*\\label\{([^}]+)\}/)?.[1]});
  scanBody(t.b+1,matches[i+1]?.index??(last>0?last:s.length))
 });
 for(const file of Object.keys(files)){
  if(file===MAIN||file===BIB||file===HI||!file.toLowerCase().endsWith('.tex'))continue;
  const docText=files[file];let from=0;
  section('file:'+file,file,'章节文件');
  const blocks=[...docText.matchAll(/^[ \t]*\\(?:chapter|section|subsection|subsubsection)\*?\s*(?:\[[^\]]*\])?\{/gm)];
  current.at=0;
  const fileSection=current;
  const addBody=(a,b)=>scanBody(a,b,file);
  for(const [index,m] of blocks.entries()){
   const t=braces(docText,m.index);if(!t)continue;
   addBody(from,m.index);
   if(index===0&&!fileSection.blocks.length)sections.pop();
   section('file:'+file+':'+index,t.text,file,1);add(file,m.index,t.b+1,'heading','章节标题');from=t.b+1
  }
  addBody(from,docText.length)
 }
 section('hi','投稿亮点','Highlights');
 const h=files[HI];let li=[...h.matchAll(/^- .+$/gm)];
 if(li.length)li.forEach((m,i)=>add(HI,m.index,m.index+m[0].length,'highlight','亮点 '+(i+1)));
 else add(HI,0,h.length,'code','Highlights 文本');
 section('bib','参考文献','References');
 const bib=files[BIB],bs=[...bib.matchAll(/^@\w+\s*\{\s*([^,\s]+)/gm)];
 if(bs.length)bs.forEach((m,i)=>add(BIB,m.index,bs[i+1]?.index??bib.length,'entry',m[1]));
 else add(BIB,0,bib.length,'code','BibTeX');
 section('settings','排版设置','LaTeX preamble');
 if(first>0&&first<doc)add(MAIN,0,first,'code','导言区');else if(doc>0)add(MAIN,0,doc,'code','导言区');
 const ordered=Object.create(null);
 for(let file of Object.keys(files)){
  ordered[file]=all.filter(x=>x.file===file).sort((a,b)=>a.start-b.start);
  for(let i=1;i<ordered[file].length;i++)if(ordered[file][i-1].end>ordered[file][i].start)throw Error('识别到重叠的 LaTeX 结构，请先在源码模式修复。')
 }
 function build(){
  const draft={};
  for(const [file,blocks] of Object.entries(ordered)){
   let v='',p=0;
   for(let b of blocks){v+=files[file].slice(p,b.start)+b.raw;p=b.end}
   draft[file]=v+files[file].slice(p)
  }
  return draft
 }
 if(!sections[0].blocks.length)sections.shift();
 return {sections,all,ordered,build,counter}
}

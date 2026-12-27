// Coarse 4-bit luminance and colour-difference descriptors from 4.8's
// equipment directory. A confident contradiction vetoes a drag. A name
// alone never authorizes using a tile, choosing a target or issuing input.
const profiles={
  '破解芯片LV.3':'89999888bda887aa9989bbb97aa9bc87a9dbbbccbbbaadacb68b67',
  '炫酷墨镜LV.1':'aa89b78c9aa687963544356a97748b76b7ecaba998a98cec9a9cba',
  '炫酷墨镜LV.2':'aa89b78c9aa687963544356a97748b76b7ecaba999a99cec9a9cbb',
  '数据拷贝仪LV.3':'9a87679b8697855888787869a9969a7797dca8898888ad76987987',
  '炫酷墨镜LV.3':'aa89b78c9aa687963544356a97748a76b7ecaba999a9acec9a9ca8',
  '轮滑鞋':'2297722299963887c9ced9c9cdca664686228988888889a9898899',
  '折叠小刀':'224932228b52268622587674cbb986552222888888888999aa9899',
  '和平手枪':'5643226889766ab899225887223687222487888888889aa99aa999',
  '幸运星':'2337626bbb727cccb89ccbebbbdc72437b32899998878757324558',
  '生命之花':'2387743ada766cdc8679cb66589794347842888888888989879989',
  '量产型装甲':'2672423b9784688a84877782878652368632888888888999aa8aa9',
  '以太钻头':'3332224887632689972569a82378a42244538888888889a99a9999',
  '光能电池':'22685223cab627cb975b7995697532354222888888888989988899',
  '追逐星辰':'997889bc8799979bbc8acb89ac9897779869677788777abba99bbb',
  '光速螺旋桨':'9ab999aab998ba78aaaa88a9baaa899aba8a757665767767677767',
  '武器大师':'7c9857aa6577575776686776776557664345888899887666667676',
  '高周波电锯':'4433444546735a6565a87673695843687544ea9a99b9d888888998',
  '信心注入器':'9a8788bb7b97b8baa9acc99988a9caa89cbacaabbabaca9999999a',
  '反卫星狙击枪':'645559549978567336a66444b54445656564a69aa8acc948888999',
  '掩体生成枪':'bbaddcabcbcdccc8aadbd9b9dcbd99dbcd9a566899889a87aa999a',
  '蓄能帆':'88786978996894a889678a7789a99a78aba7777888798899768868',
  '随便骰子':'c9ca9a9aebb99b99a9898889978789b867ac778656767564676575',
  '热血沸腾拳':'5877558987678944676344745659748666a8cccb9ada9678787787',
  '胜利之旗':'bb679aa99869aa9ab99878a979887a9a99989888889895767a6465',
  '生命之环':'96889976acaba9a9a89a9abbccc788a9a968677767776655454556',
  '痛觉阻断芯片':'ca96a9a878999a9966b99869eb898bdcb7ab685897466778668668',
  '物质分解液':'45667457687578888768899678887769b976777677786475444424',
  '很硬的甲':'976999cc6898bdbbdacddbb7dddb7abbcb977767777769aa99999a',
  '闪光手榴弹':'976586d658a5776556a85967669688544588898999999667667767',
  '光能盾牌':'68ba97bdbbb8abbba99baabbabaa8a88996499aaa9aaa512201216',
  '虫洞掘进钻头':'77baa667b665644477754466654446558876babbabbbbaaaaaaaab',
  '行星钻地弹':'967b7a85cda68aefb67b9b6489888778888b9999899a9676577555',
  '永动机':'85688968a879999788759779bcb7678aa996788899887977877889',
  '反重力皮靴':'457657658546556545656646765437645877dbcda9999a88a99888',
  '火力风暴潮':'b76899a7676a96677777866777744665668a888888878776777776',
  '电磁弹射器':'b97879977778a977787777695568797449a8998999999687a789a7',
  '反螺旋舞步':'97a9a768756976864986774676536a554849554565665a99a99999',
  '流星飞翼':'bbbabadbbeaaca97baa8a8997989ad8778ab999a99a99565896b95',
  '星航履':'b8847d998ca99a9ecc98ce95beb8798957aec99b98999376368776',
  '碎星斩舰刀':'8659778686889a9898ceb9b9bbddd7eaacb9888857888c999a9999',
  '杀红眼':'aa9567897346767366459497aa95797a65baa99c9baba588888785',
  '动能激发剑':'8766898668c7658e86856766796657987698addbad9ba987988899',
  '战场进化手册':'663355543333533447334476555675467677cbddcccdc888888888',
  '天基轨道炮':'4554986adab778bea6699bd57aa8949a8894877778877989998799',
  '未唱名面具':'cbcacdcc89dbcafbccdfffbb9abbcbdcabce797887787989889999',
  '斩首行动':'cac8efdb897dcab9a9b9ceaa889bcd979acc667767676988888989',
  '冷笑话引擎':'99a88766aa8789ca67a6a8567c9758886779877897988968738569',
  '绝对热量':'aa99dd88bb9b999b889a9699b75476dd855699b88cba989b78dba8',
  '追逐星辰·特权':'997889bc8799979bbc8acb89ac98b977989d677788777abba99bbb',
  '光速螺旋桨·特权':'9ab999aab998ba78aaaa88a9baaa9a9abaad757665767767677769',
  '高周波电锯·特权':'4433444546735a6565a8767369587868758dea9a99b9988988999a',
  '痛觉阻断芯片·特权':'ca96a9a878999a9966b99868eb89aadcb8ad68589746777866867a',
  '反重力皮靴·特权':'45765765854655654565664676547964589ddbcda9988a88a9988a',
  '火力风暴潮·特权':'b76899a7676a9667777786677774886566ad888888878776777789',
  '仙舟舰队星徽':'9b889897776999dd9789cca798ab99896887878666868676787676',
  '幻月游戏星徽':'9ba9a9aacb99acdfd89cedd8aadeb9897897888788889787999786',
  '追击星徽':'9a989887687889bf9787ab77977a88886786767566768555565555',
  '群攻星徽':'9b999899ba899bafb79abcb899bca98868979aababaaa677888776',
  '连击星徽':'9b999899998999dea79aeda8a9bba98878979a9a9a9a9545565555',
  '守护星徽':'9a889898777889aa9689bb97979a88786886889888989677898776',
  '千星商会星徽':'9ba99888886696886788cb9888baa6776977889888989676797676',
  '能量星徽':'aaaaa889ab8799dca89accb889ccb6867a77778767878787898786',
  '红钻':'3796644a8766887765676765458973457853cbcbedcdc888888888',
  '蓝钻':'45587435b97549a9857aa9758ab843898743777756648bababbbab',
  '财富宝钻':'dcd9acddccfcbefffdefffddbbacdbdc9a9c7676768869a9988aa9',
  '金垃圾袋':'b88889bb9ab7bdcb97bcbcb88abcbb9a89ad99999aaa8446424438',
  '红烧狮子头':'5aa887a8666aa95689948679b8858e6babcfbababaaa7666666568',
  '蝶豆糕':'cbbbbc99ccab99ca9aab99babaaabdccbbcfa9a9b9997aabcdcab9',
  '迷境烤红薯':'bbb9baee99bac9b99999976a7556bebbbbdfbbabbbba7985766888',
  '救世烩面':'b7677b8cdca78bccc88bbca78889adc856bf999999997666434577',
  '明星苏乐达':'ab8898aa899aa8997a8887ab8879ad7899bf7788a89a6345353437',
  '数据拷贝仪LV.1':'9a87679b8697855888787869a9969b7787dca88988888d7698898a',
  '病毒防火墙LV.1':'adcdcaaccecdbbc9bb9cdcccbddccb9bdbec9999799989687a7859',
  '数据拷贝仪LV.2':'9a87679b8697855888787879a9969b7787dca88988889d7698898a',
  '病毒防火墙LV.2':'adcdcaaccecdbbc9bb9cdcdcaddccb9bdbec9999799999687a785a',
  '星核猎手卡带+':'9888a884885775a75766765956668a7887dccbccacbcacbcbbbbb8',
  '翻飞之币':'a8687797876877a7587787787667897878697989a9898867646657',
  '幻造巨铠':'99789b9777886b98bc78877766666766778899aaaa99b554556665',
};
const references=Object.entries(profiles).map(([name,hash])=>[name,Uint8Array.from(hash,c=>parseInt(c,16))]);
// An ordinary Firestorm can carry a purple Stellaron Hunter bonus. Its
// bright corner resembles the privileged tier. Keep the normal name and
// compare the two exemplars as a single class against all other tiers.
const hunterStorm=Uint8Array.from('aa7899b6766a97677777767767559c6446bc88888888967677888a',c=>parseInt(c,16));
// The ordinary version selected by a token can display a white zero.
// Its two inset shapes are deliberately kept out of the generic classifier.
const stormFrame=Uint8Array.from('aa78a9b6667a97776776766667645664558a889888888676777777',c=>parseInt(c,16));
const stormInset=Uint8Array.from('b77889a76769866777677776676666555579888888878776777787',c=>parseInt(c,16));
export function countedStormShape(outer,inner){
  if(![outer,inner].every(p=>p?.length===108 && p.every(v=>Number.isFinite(v) && v>=0 && v<=255)))return false;
  const a=describe(outer),b=describe(inner);
  return error(a,stormFrame)<=18 && error(b,stormInset)<=15 &&
    references.every(([label,sig])=>label==='火力风暴潮' || error(a,sig)>=30 && error(b,sig)>=27);
}
function describe(rgb){
  const vec=new Uint8Array(54);
  for(let i=0;i<36;i++){
    const j=3*i;
    vec[i]=Math.min(15,Math.round((rgb[j]+2*rgb[j+1]+rgb[j+2])/64));
  }
  let index=36;
  for(const c of [0,2])for(let y=0;y<6;y+=2)for(let x=0;x<6;x+=2){
    let chroma=0;
    for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
      const p=3*((y+dy)*6+x+dx);
      chroma+=rgb[p+c]-rgb[p+1];
    }
    vec[index++]=Math.min(15,Math.max(0,Math.round(chroma/100)+8));
  }
  return vec;
}
function error(a,b){
  let total=0;
  for(let i=0;i<54;i++)total+=Math.abs(a[i]-b[i])*(i<36?1:2);
  return total;
}

// Compare both known heights against each item before comparing items.
// The close LV.1/LV.2 and privileged variants must be allowed to abstain.
export function identifyGearTile(high,low){
  if(![high,low].every(s=>s?.length===108 && s.every(v=>Number.isFinite(v) && v>=0 && v<=255)))return;
  const a=describe(high),b=describe(low);
  let best=Infinity,runner=Infinity,name;
  for(const [label,sig] of references){
    let score=Math.min(error(a,sig),error(b,sig));
    if(label==='火力风暴潮'){
      const tag=Math.min(error(a,hunterStorm),error(b,hunterStorm));
      if(tag<=20)score=Math.min(score,tag);
    }
    if(score<best){runner=best;best=score;name=label;}
    else if(score<runner)runner=score;
  }
  if(best<=60 && runner-best>=15)return name;
}

// Tier variants can have the same artwork. Matching the family can
// corroborate a cell border but never selects a tier for a transfer.
function matchesFamily(sample,family){
  if(sample?.length!==108)return false;
  const token=describe(sample);
  let best=Infinity,other=Infinity;
  for(const [label,sig] of references){
    const d=error(token,sig);
    if(label.startsWith(family))best=Math.min(best,d);
    else other=Math.min(other,d);
  }
  return best<=55 && other-best>=15;
}
export const isGlassesIcon=sample=>matchesFamily(sample,'炫酷墨镜LV.');
export const isCopyModIcon=sample=>matchesFamily(sample,'数据拷贝仪LV.');
export const isFirewallIcon=sample=>matchesFamily(sample,'病毒防火墙LV.');

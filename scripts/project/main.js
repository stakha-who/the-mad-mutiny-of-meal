// The Mad Mutiny of Meal | лабиринт.
// Ввод, звук, переходы и обработка гибели остаются на листах Construct.
// Изменять частоту появления можно в группе «Противники», лимита нет.
const HOME_CAP=2;
const SPAWN_CLEARANCE=128; // четыре тайла между центром героя и новой точкой появления
const PATROL_RADIUS=192;
const PATROL_LEG=144;
const WALK_SPEED=48;
const STEP = 16;             // половина тайла
const EDGE = 14.75;          // половина ширины невидимого NavProbe
const ENEMY_SPACING = 30;
const HERO_SPACING = 30;
const HIT_DISTANCE = HERO_SPACING + 0.5;
const RELEASE_DISTANCE = HERO_SPACING + 4;
const ATTACK_RECOVERY = 0.55;
const MIN_ENEMY_SPEED = 180;
const MAX_ENEMY_SPEED = 220;
const MOVE_STEP = 3;
const BUCKET = 40;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
const sq = n => n * n;
const dist2 = (a, b) => sq(a.x - b.x) + sq(a.y - b.y);

function rollEnemySpeed() {
    return MIN_ENEMY_SPEED + Math.floor(Math.random() * (MAX_ENEMY_SPEED - MIN_ENEMY_SPEED + 1));
}

// Доля шага до первого касания окружностей. Результат всегда лежит
// на запрошенном отрезке и не может отбросить объект назад.
function contactFraction(start, dx, dy, obstacle, spacing) {
    const ox = start.x - obstacle.x;
    const oy = start.y - obstacle.y;
    const toward = ox * dx + oy * dy;
    if (toward >= 0) return 1;
    const gap = ox * ox + oy * oy - spacing * spacing;
    if (gap < 1e-7) return 0;
    const length2 = dx * dx + dy * dy;
    const discriminant = toward * toward - length2 * gap;
    if (discriminant <= 0) return 1;
    return Math.min(1, gap / (-toward + Math.sqrt(discriminant)));
}

// Группы атласа: 0–2, 3–5 и 6–11. Кадр 12 — только нижняя скорлупа.
const EGG_END=[0,2,5,12];
function eggFrameAt(states,index,phase,now) {
    if(!phase) { states.delete(index); return 0; }
    let state=states.get(index);
    if(!state || state.phase!==phase) {
        const was=state?.phase ?? 0;
        // При лечении сразу возвращаем целое или частично целое яйцо.
        // При нескольких попаданиях подряд продолжаем с текущего кадра.
        const from=phase<was ? EGG_END[phase] : !state ? 0 :
            Math.min(EGG_END[was]+1,state.from+Math.floor((now-state.at)*16+1e-7));
        state={phase,from,at:now};
        states.set(index,state);
    }
    return Math.min(EGG_END[phase],state.from+Math.floor(Math.max(0,now-state.at)*16+1e-7));
}

// Состояния яйца слева направо: 0 целое, 1 трещина, 2 надлом, 3 разбито.
// При потере здоровья первым разрушается крайнее правое яйцо.
function eggFrames(hp) {
    return Array.from({length:5}, (_,i) => 3 - clamp(Math.floor(hp) - i * 3, 0, 3));
}

// Стены и основания сундуков неподвижны. Измеряем фактические Solid
// движка при старте. Пустая плитка или выключенный Solid пути не закрывает.
class Maze {
    constructor(runtime) {
        this.width = runtime.layout.width;
        this.height = runtime.layout.height;
        this.probe = runtime.objects.NavProbe.getFirstInstance();
        this.cols = Math.ceil(this.width / STEP);
        this.rows = Math.ceil(this.height / STEP);
        this.cells = new Map();
        this.fields = new Map();
        const n = this.cols * this.rows;
        this.queue = new Int32Array(n);
        for (let y=STEP; y<this.height; y+=STEP) {
            for (let x=STEP; x<this.width; x+=STEP) {
                if (!this.free(x, y)) continue;
                const id = this.key(x, y);
                this.cells.set(id, {x, y, id, edges:[]});
            }
        }
        // Не срезать угол даже наискосок. Для осевых рёбер проверяем
        // промежуток между центрами ячеек, в том числе около сундуков.
        for (const c of this.cells.values()) {
            for (const [dx,dy] of [[STEP,0],[0,STEP]]) {
                const d=this.cells.get(this.key(c.x+dx,c.y+dy));
                if (d && this.free(c.x+dx/2,c.y+dy/2)) {
                    c.edges.push(d); d.edges.push(c);
                }
            }
        }
        this.probe.setPosition(-80, -80);
    }

    key(x,y) { return (y/STEP)*this.cols + x/STEP; }

    free(x,y) {
        if (x <= EDGE || y <= EDGE || x >= this.width-EDGE || y >= this.height-EDGE)
            return false;
        this.probe.setPosition(x,y);
        return !this.probe.testOverlapSolid();
    }

    nearest(x,y) {
        const cx=Math.round(x/STEP)*STEP, cy=Math.round(y/STEP)*STEP;
        let best=null, score=Infinity;
        for(let i=-2;i<=2;i++) for(let j=-2;j<=2;j++) {
            const c=this.cells.get(this.key(cx+i*STEP,cy+j*STEP));
            if(!c || !c.edges.length) continue;
            const d=sq(c.x-x)+sq(c.y-y);
            if (d<score) { best=c; score=d; }
        }
        return best;
    }

    // Одно поле расстояний для всех, кто заметил героя в этой точке.
    field(goal) {
        if (this.fields.has(goal.id)) return this.fields.get(goal.id);
        const distances = new Int16Array(this.queue.length).fill(-1);
        distances[goal.id]=0;
        let first=0,last=1;
        this.queue[0]=goal.id;
        while(first<last) {
            const c=this.cells.get(this.queue[first++]);
            for(const next of c.edges) {
                if(distances[next.id] !== -1) continue;
                distances[next.id]=distances[c.id]+1;
                this.queue[last++]=next.id;
            }
        }
        if(this.fields.size>=8) this.fields.delete(this.fields.keys().next().value);
        this.fields.set(goal.id,distances);
        return distances;
    }

    straight(e, target) {
        const steps=Math.ceil(Math.sqrt(dist2(e,target))/6);
        if (steps>48) return false;
        for (let i=1;i<=steps;i++) {
            const f=i/steps;
            if (!this.free(e.x+(target.x-e.x)*f, e.y+(target.y-e.y)*f)) return false;
        }
        return true;
    }

    waypoint(e, target) {
        const c=this.nearest(e.x,e.y), g=this.nearest(target.x,target.y);
        if(!c || !g || c===g) return target;
        const field=this.field(g);
        if(field[c.id]<0) return target;
        let next=c;
        for (const n of c.edges) {
            if(field[n.id]<field[next.id] ||
               (field[n.id]===field[next.id] && dist2(n,target)<dist2(next,target))) next=n;
        }
        // Перед поворотом выйти на ось узкого прохода.
        if ((c.x===next.x && Math.abs(e.x-c.x)>0.75) ||
            (c.y===next.y && Math.abs(e.y-c.y)>0.75)) return c;
        return next;
    }
}

// Локальный индекс соседей. Увеличение толпы вдали не усложняет
// проверку свободного места у конкретной точки появления.
class Crowd {
    constructor(list) {
        this.bins=new Map();
        for(const e of list) this.insert(e);
    }
    key(x,y) { return Math.floor(x/BUCKET)+Math.floor(y/BUCKET)*10000; }
    insert(e) {
        const k=this.key(e.x,e.y);
        if(!this.bins.has(k)) this.bins.set(k,new Set());
        this.bins.get(k).add(e);
    }
    near(x,y,ignore,radius=BUCKET) {
        const result=[];
        const left = Math.floor((x - radius) / BUCKET);
        const right = Math.floor((x + radius) / BUCKET);
        const top = Math.floor((y - radius) / BUCKET);
        const bottom = Math.floor((y + radius) / BUCKET);
        for(let j=top;j<=bottom;j++) for(let i=left;i<=right;i++) {
            const bin=this.bins.get(i+j*10000);
            if(bin) for(const b of bin) {
                if(b!==ignore && sq(b.x-x)+sq(b.y-y)<sq(radius)) result.push(b);
            }
        }
        return result;
    }
    move(e,x,y) {
        const prev=this.key(e.x,e.y), next=this.key(x,y);
        if(prev!==next) this.bins.get(prev).delete(e);
        e.setPosition(x,y);
        if(prev!==next) this.insert(e);
    }
}

// Горчица доступна с начала игры.
const MUSTARD = Object.freeze({reach:71, halfAngle:118, cooldown:1, fps:32, push:200, duration:0.30, stun:1});
const ARC_SIN = Math.sin(MUSTARD.halfAngle * Math.PI / 180);
const ARC_COS = Math.cos(MUSTARD.halfAngle * Math.PI / 180);

// Контуры кадров food из objectTypes/enemy.json. Координаты нормированы, центр (0.5, 0.5).
const FOOD_POLYGONS = [
    [0.8625,0.5,0.8139342,0.68125,0.5278344,0.8550418,0.31875,0.8139342,0.1860658,0.68125,0.1375,0.5,0.3173158,0.1875,0.7227456,0.2275614],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1375,0.5,0.2596316,0.2451842,0.5,0.1375,0.68125,0.1860658],
    [0.8528691,0.5359429,0.68125,0.8139342,0.5,0.8625,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375],
    [0.8125,0.625,0.6024519,0.8350481,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.8139342,0.31875],
    [0.8625,0.5,0.68125,0.8139342,0.5,0.8625,0.3053026,0.8004868,0.1375,0.5,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8125,0.6826842,0.5,0.8625,0.31875,0.8139342,0.1875,0.6826842,0.2855737,0.2192421,0.5,0.1375,0.68125,0.1860658,0.8125,0.3173158],
    [0.8509232,0.5432053,0.8139342,0.68125,0.68125,0.8139342,0.4740691,0.8555518,0.1720819,0.6290614,0.1860658,0.31875,0.3158711,0.1889447,0.75,0.375],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.7629816,0.7322026,0.5,0.8625,0.239182,0.7343662,0.2057011,0.2991147,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658,0.801682,0.3064978],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8139342,0.68125,0.5,0.8625,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5790026,0.1586687,0.8215988,0.3473546],
    [0.8625,0.5,0.68125,0.8139342,0.31875,0.8139342,0.1860658,0.68125,0.1860658,0.31875,0.31875,0.1860658,0.5,0.1375,0.68125,0.1860658],
    [0.8625,0.5,0.68125,0.8139342,0.5,0.8625,0.31875,0.8139342,0.1860658,0.68125,0.1846288,0.324113,0.5806413,0.1591078,0.8139342,0.31875]
];

// Ось X направлена вдоль удара. У сектора шире 180° исключённый угол выпуклый.
// Достаточно проверить концы той части ребра, которая попала в круг.
function swingEdge(ax,ay,bx,by) {
    const dx=bx-ax, dy=by-ay, len2=dx*dx+dy*dy;
    if(len2===0) return false;
    const near=-(ax*dx+ay*dy)/len2;
    const gap=sq(MUSTARD.reach)-sq(ax+near*dx)-sq(ay+near*dy);
    if(gap < -1e-7) return false;
    const span=Math.sqrt(Math.max(0,gap)/len2);
    const lo=Math.max(0,near-span), hi=Math.min(1,near+span);
    if(lo>hi+1e-9) return false;
    return inArc(ax+lo*dx,ay+lo*dy) || inArc(ax+hi*dx,ay+hi*dy);
}

function inArc(x,y) {
    return x*ARC_SIN >= Math.abs(y)*ARC_COS-1e-7;
}

function insideSwing(hero, enemy, angle) {
    const dx=enemy.x-hero.x, dy=enemy.y-hero.y, d2=dx*dx+dy*dy;
    const w=enemy.width, h=enemy.height;
    if(d2>sq(MUSTARD.reach+Math.hypot(w,h)/2)) return false;
    const c=Math.cos(angle), s=Math.sin(angle);
    const x=dx*c+dy*s, y=dy*c-dx*s;
    // Центр лежит внутри всех 23 контуров.
    if(d2<=sq(MUSTARD.reach) && inArc(x,y)) return true;
    const points=FOOD_POLYGONS[enemy.animationFrame];
    const u=Math.cos(enemy.angle-angle), v=Math.sin(enemy.angle-angle);
    let ax,ay;
    for(let i=0;i<=points.length;i+=2) {
        const j=i%points.length;
        const px=(points[j]-0.5)*w, py=(points[j+1]-0.5)*h;
        const bx=x+px*u-py*v, by=y+px*v+py*u;
        if(i>0 && swingEdge(ax,ay,bx,by)) return true;
        ax=bx; ay=by;
    }
    return false;
}

function showEnemyHP(runtime, e) {
    const uid=e.instVars.HealthbarUID;
    const bar=uid>0 && runtime.getInstanceByUid(uid);
    if(!bar) return;
    bar.progress=Math.max(0,e.instVars.health);
    bar.isVisible=e.instVars.health>0;
    bar.setPosition(e.x-25,e.y-40);
}

class Mustard {
    constructor(runtime) {
        this.rt=runtime;
        const o=runtime.objects;
        this.slash=o.MustardSlash.getFirstInstance();
        // В исходных кадрах радиус дуги около 50 пикселей из 128.
        this.slash.width=this.slash.height=180;
        // Старые сохранения могут содержать видимый текстовый таймер.
        const old=o.MustardHUD.getFirstInstance();
        if(old) {old.isVisible=false;old.text='';}
        this.icon=o.MustardPanel.getFirstInstance();
        this.icon.width=this.icon.height=128;
        this.icon.isVisible=true;
        this.readyAt=0;
        this.started=null;
        this.update(o.player.getFirstInstance());
    }

    clearPath(hero,e,probe) {
        // Учитываем те же заграждения, за которыми враг не видит героя.
        // При непосредственном контакте проверяем короткий отрезок пробой Solid:
        // направление взгляда и видимость врага в упор не блокируют взмах.
        if(dist2(hero,e)>sq(HIT_DISTANCE) && !e.behaviors.LineOfSight.hasLOStoPosition(hero.x,hero.y)) return false;
        // Небольшая проба дополнительно проверяет Solid основания сундуков.
        const x=probe.x,y=probe.y,w=probe.width,h=probe.height;
        try {
            probe.width=2; probe.height=2;
            const steps=Math.ceil(Math.sqrt(dist2(hero,e))/2);
            for(let i=1;i<steps;i++) {
                probe.setPosition(hero.x+(e.x-hero.x)*i/steps,hero.y+(e.y-hero.y)*i/steps);
                if(probe.testOverlapSolid()) return false;
            }
            return true;
        } finally {
            probe.width=w; probe.height=h;
            probe.setPosition(x,y);
        }
    }

    attack(hero,probe,minds) {
        const now=this.rt.gameTime;
        if(now+1e-8<this.readyAt || this.rt.dt<=0 || hero.instVars.Health<=0) return;
        this.started=now;
        this.readyAt=now+MUSTARD.cooldown;
        const angle=hero.angle;
        // Ось дуги на исходных кадрах отклонена на −58° от направления вправо.
        this.slash.angle=angle+58*Math.PI/180;
        this.slash.moveToTop();
        this.update(hero);
        // За один взмах каждый противник получает один толчок от героя без урона.
        for(const e of this.rt.objects.enemy.getAllInstances()) {
            if(e.instVars.health<=0 || !insideSwing(hero,e,angle) || !this.clearPath(hero,e,probe)) continue;
            const ai=minds.get(e.uid) || {detour:false};
            const direction=Math.atan2(e.y-hero.y,e.x-hero.x);
            ai.push={x:Math.cos(direction),y:Math.sin(direction),progress:0};
            ai.speed=0;
            minds.set(e.uid,ai);
        }
    }

    update(hero) {
        const now=this.rt.gameTime;
        const icon=this.icon, view=icon.layer.getViewport();
        icon.setPosition(view.right-32,view.bottom-74);
        // Кадр 0 в покое. Полный цикл из 60 кадров длится ровно одну перезарядку.
        const left=this.readyAt-now;
        const iconFrame=left<=1e-8 ? 0 :
            clamp(Math.floor(60*(1-left/MUSTARD.cooldown)+1e-8),0,59);
        icon.opacity=1;
        if(icon.animationFrame!==iconFrame) icon.animationFrame=iconFrame;
        if(this.started===null) return;
        const frame=Math.floor((now-this.started)*MUSTARD.fps);
        if(frame>=9) {
            this.slash.isVisible=false;
            this.started=null;
        } else {
            this.slash.setPosition(hero.x,hero.y);
            this.slash.animationFrame=frame;
            this.slash.isVisible=true;
        }
    }

    hide() {
        this.slash.isVisible=this.icon.isVisible=false;
    }
}

class Level {
    constructor(runtime, saved=null) {
        this.rt=runtime;
        const o=runtime.objects;
        this.map=new Maze(runtime);
        this.minds=new Map();
        this.contacts=new Map();
        const body=o.PlayerBody.getFirstInstance();
        this.playerPosition={x:body.x,y:body.y};
        this.camera=null;
        this.lastHP=-1;
        this.active=true;
        // null — герой ещё не сдвинулся. Старые сохранения продолжают бой без нового бонуса.
        this.safeUntil=saved ? (saved.safeUntil===undefined ? 0 : saved.safeUntil) : null;
        this.mustard=new Mustard(runtime);
        this.markers=[];
        const origins=o.EnemySpawns.getFirstInstance();
        for(let i=1;i<=origins.getImagePointCount();i++) {
            const [x,y]=origins.getImagePoint(i);
            this.markers.push({x,y});
        }
        // При загрузке Construct уже вернул сундуки, здоровье, позиции и скорости.
        if(saved) {
            this.minds=new Map(saved.minds);
            for(const e of o.enemy.getAllInstances()) this.assignHome(e);
            // Старый диапазон 165–205 сдвигаем один раз, сохраняя разницу скоростей.
            if(!saved.eggTracks) for(const enemy of o.enemy.getAllInstances()) {
                enemy.instVars.MoveSpeed=clamp(enemy.instVars.MoveSpeed+15,MIN_ENEMY_SPEED,MAX_ENEMY_SPEED);
            }
            this.contacts=new Map(saved.contacts);
            this.playerPosition=saved.position;
            this.camera=saved.camera;
            // В ранних сохранениях горчица могла быть ещё не получена.
            const oldDuration=saved.cooldown ?? 1.5;
            const readyAt=(saved.readyAt ?? 0)-oldDuration+MUSTARD.cooldown;
            this.mustard.readyAt=clamp(readyAt,0,runtime.gameTime+MUSTARD.cooldown);
            this.mustard.started=saved.started ?? null;
            this.mustard.update(o.player.getFirstInstance());
            this.syncHero();
            return;
        }
        // Лом распределяется при старте. Брокколи зависит от здоровья при открытии сундука.
        const loot=o.LootSpawns.getFirstInstance();
        const chests=o.Chest.getAllInstances();
        const chestAt=index=>{
            const [x,y]=loot.getImagePoint(index);
            return chests.reduce((a,b)=>dist2(a,{x,y})<=dist2(b,{x,y})?a:b);
        };
        chestAt(1+Math.floor(Math.random()*12)).instVars.hasCrowbar=true;
        for (const e of o.enemy.getAllInstances()) {
            e.instVars.MoveSpeed=rollEnemySpeed();
            if (!this.map.free(e.x,e.y)) {
                const spot=this.map.nearest(e.x,e.y);
                if(spot) e.setPosition(spot.x,spot.y);
            }
            this.assignHome(e);
        }
        this.syncHero();
    }

    syncHero() {
        const o=this.rt.objects, body=o.PlayerBody.getFirstInstance();
        const hero=o.player.getFirstInstance();
        if(!body || !hero) return;
        hero.setPosition(body.x,body.y);
        // Стабильная точка камеры, независимая от поворота спрайта.
        // Зона в один пиксель поглощает субпиксельные коррекции у стен.
        if(!this.camera) this.camera={x:body.x,y:body.y};
        for(const axis of ['x','y']) {
            const delta=body[axis]-this.camera[axis];
            if(Math.abs(delta)>1) this.camera[axis]=body[axis]-Math.sign(delta);
        }
        this.rt.layout.scrollTo(this.camera.x,this.camera.y);

        if(this.lastHP!==hero.instVars.Health) {
            this.lastHP=hero.instVars.Health;
            const frames=eggFrames(this.lastHP);
            for(let i=0;i<5;i++) hero.instVars['Egg'+(i+1)]=frames[i];
        }
    }

    // Закрепляем врага за исходной точкой даже во время погони.
    assignHome(e,index) {
        const ai=this.minds.get(e.uid) || {speed:0,detour:false};
        if(!this.markers[ai.home] && this.markers.length) {
            ai.home=index ?? this.markers.reduce((best,p,i)=>
                dist2(e,p)<dist2(e,this.markers[best]) ? i : best,0);
        }
        this.minds.set(e.uid,ai);
        return ai;
    }

    spawn() {
        const o=this.rt.objects,body=o.PlayerBody.getFirstInstance();
        if(!this.active || !body || !o.player.getFirstInstance()) return;
        const enemies=o.enemy.getAllInstances().filter(e=>e.instVars.health>0);
        const count=this.markers.map(()=>0);
        for(const e of enemies) count[this.assignHome(e).home]++;
        // Пересчитываем ближайшие три при каждом срабатывании таймера.
        const choices=this.markers.map((p,i)=>({p,i,d:dist2(p,body)}))
            .sort((a,b)=>a.d-b.d).slice(0,3)
            .filter(c=>c.d>sq(SPAWN_CLEARANCE) && count[c.i]<HOME_CAP);
        while(choices.length) {
            const [{p,i}]=choices.splice(Math.floor(Math.random()*choices.length),1);
            // Не переносим появление на соседние тайлы, если точка занята.
            const spot=p;
            if(!this.map.free(p.x,p.y) ||
                enemies.some(e=>dist2(e,spot)<sq(ENEMY_SPACING))) continue;
            const e=o.enemy.createInstance(o.player.getFirstInstance().layer.name,spot.x,spot.y,false);
            e.animationFrame=Math.floor(Math.random()*23);
            e.width=e.height=40;
            e.instVars.MoveSpeed=rollEnemySpeed();
            this.assignHome(e,i);
            return;
        }
    }

    // Только соседние проходимые клетки в пределах патруля, без перехода сквозь стены.
    patrolGoal(e,ai,now) {
        const home=this.markers[ai.home];
        if(!home) return;
        if(!home.route) {
            const seed=this.map.nearest(home.x,home.y);
            home.route=seed?[seed]:[];
            const seen=new Set(home.route);
            for(const cell of home.route) for(const next of cell.edges) {
                if(!seen.has(next) && dist2(next,home)<=sq(PATROL_RADIUS)) {
                    seen.add(next);
                    home.route.push(next);
                }
            }
        }
        const away=dist2(e,home)>sq(PATROL_RADIUS+2);
        if(ai.patrol && ai.target && now<ai.retarget && dist2(e,ai.target)>4 &&
           (!away || ai.returning)) return;
        ai.patrol=true;
        ai.returning=away;
        const options=away?[]:home.route.filter(p=>dist2(p,e)>sq(32) &&
            dist2(p,e)<=sq(PATROL_LEG) && this.map.straight(e,p));
        const goal=options.length?options[Math.floor(Math.random()*options.length)]:home.route[0] || home;
        ai.target={x:goal.x,y:goal.y};
        ai.retarget=now+PATROL_LEG/WALK_SPEED+0.5;
        ai.detour=!this.map.straight(e,goal);
        ai.nextCheck=now+0.2;
    }

    protectedStart() {
        return this.safeUntil===null || this.rt.gameTime+1e-8<this.safeUntil;
    }

    see(enemies) {
        if(!this.active || this.protectedStart()) return;
        const hero=this.rt.objects.PlayerBody.getFirstInstance();
        if(!hero) return;
        for(const e of enemies) {
            const ai=this.assignHome(e);
            if(ai.patrol) ai.detour=false;
            ai.patrol=false;
            ai.target={x:hero.x,y:hero.y};
            ai.seen=this.rt.gameTime;
            this.minds.set(e.uid,ai);
        }
    }

    dropKetchup(enemies) {
        const o=this.rt.objects;
        const topTilemap=o["КартаТайлов"].getFirstInstance();
        for(const enemy of enemies) {
            const drop=o.ketchup.createInstance(topTilemap.layer.name,enemy.x,enemy.y,false);
            drop.angle=enemy.angle;
            // Сразу над верхней картой тайлов, ниже всех персонажей.
            drop.moveAdjacentToInstance(topTilemap,true);
        }
    }

    movePlayer(body,crowd) {
        const start=this.playerPosition;
        const dx=body.x-start.x,dy=body.y-start.y;
        const distance=Math.hypot(dx,dy);
        if(distance===0) return;
        // Телепортация на карте задаёт новую исходную позицию.
        if(distance<=Math.max(32,200*this.rt.dt+2)) {
            const neighbours=crowd.near(start.x,start.y,null,HERO_SPACING+distance+1);
            let fraction=1, blocker=null;
            for(const e of neighbours) {
                const hit=contactFraction(start,dx,dy,e,HERO_SPACING);
                if(hit<fraction) { fraction=hit; blocker=e; }
            }
            if(blocker) {
                body.setPosition(start.x+dx*fraction,start.y+dy*fraction);
                // Если движение задело стену по диагонали, сохраняем
                // предыдущую свободную позицию.
                if(body.testOverlapSolid()) body.setPosition(start.x,start.y);
                // Оставляем составляющую движения вдоль противника,
                // чтобы герой мог отойти в сторону без толчка.
                const nx=body.x-blocker.x,ny=body.y-blocker.y;
                const normal2=nx*nx+ny*ny;
                if(normal2>0) {
                    const into=Math.min(0,(dx*nx+dy*ny)/normal2);
                    const slideX=(dx-nx*into)*(1-fraction);
                    const slideY=(dy-ny*into)*(1-fraction);
                    let available=1;
                    for(const e of neighbours)
                        available=Math.min(available,contactFraction(body,slideX,slideY,e,HERO_SPACING));
                    // По коротким отрезкам проверяем и стену вдоль противника.
                    const steps=Math.ceil(Math.hypot(slideX,slideY)*available/MOVE_STEP);
                    const x=body.x,y=body.y;
                    for(let i=1;i<=steps;i++) {
                        const lastX=body.x,lastY=body.y;
                        body.setPosition(x+slideX*(available*i/steps),y+slideY*(available*i/steps));
                        if(body.testOverlapSolid()) { body.setPosition(lastX,lastY); break; }
                    }
                }
            }
        }
        start.x=body.x;
        start.y=body.y;
    }

    // Передаём только остаток шага в направлении толчка. Каждый следующий
    // участник расположен дальше по этой оси, поэтому цепь не замыкается.
    pushStep(e,dx,dy,crowd,body,visited) {
        if(visited.has(e.uid)) return 0;
        visited.add(e.uid);
        let wallLimit=null;
        let limit=contactFraction(e,dx,dy,body,HERO_SPACING);
        if(!this.map.free(e.x+dx*limit,e.y+dy*limit)) {
            let lo=0,hi=limit;
            for(let i=0;i<7;i++) {
                const mid=(lo+hi)/2;
                if(this.map.free(e.x+dx*mid,e.y+dy*mid)) lo=mid;
                else hi=mid;
            }
            wallLimit=limit=lo;
        }
        const neighbours=crowd.near(e.x,e.y,e);
        for(const b of neighbours) {
            const hit=contactFraction(e,dx,dy,b,ENEMY_SPACING);
            if(hit>=limit-1e-8) continue;
            const rest=limit-hit;
            if(rest>1e-7) this.pushStep(b,dx*rest,dy*rest,crowd,body,visited);
            limit=Math.min(limit,contactFraction(e,dx,dy,b,ENEMY_SPACING));
            if(limit<1e-7) break;
        }
        visited.delete(e.uid);
        // До стены может долететь и последний враг в цепочке, вне дуги горчицы.
        if(wallLimit!==null && limit===wallLimit) {
            const ai=this.minds.get(e.uid) || {detour:false};
            ai.speed=0;
            if(!ai.push) ai.stunnedUntil=this.rt.gameTime+MUSTARD.stun;
            this.minds.set(e.uid,ai);
        }
        if(limit>1e-7) {
            crowd.move(e,e.x+dx*limit,e.y+dy*limit);
            const ai=this.minds.get(e.uid);
            if(ai) ai.speed=0;
            this.displaced.add(e.uid);
        }
        return limit;
    }

    pushEnemies(enemies,crowd,body,dt) {
        this.displaced ??= new Set();
        this.displaced.clear();
        const moving=enemies.filter(e=>e.instVars.health>0 && this.minds.get(e.uid)?.push);
        if(!moving.length) return;
        const visited=new Set();
        moving.sort((a,b)=>dist2(b,body)-dist2(a,body));
        for(const e of moving) {
            const ai=this.minds.get(e.uid),p=ai.push,before=p.progress;
            p.progress=Math.min(1,before+dt/MUSTARD.duration);
            let travel=MUSTARD.push*(sq(1-before)-sq(1-p.progress));
            while(travel>1e-6) {
                const step=Math.min(MOVE_STEP,travel);
                travel-=step;
                const f=this.pushStep(e,p.x*step,p.y*step,crowd,body,visited);
                if(f<1-1e-7 && travel+step*(1-f)>1e-6) {p.progress=1;break;}
            }
            if(p.progress>=1-1e-9) {
                delete ai.push;
                ai.stunnedUntil=this.rt.gameTime+MUSTARD.stun;
            }
        }
    }

    steer(e,ai,crowd,hero,dt) {
        if(!ai.patrol && this.rt.gameTime-ai.seen<0.18) {
            ai.target.x=hero.x;
            ai.target.y=hero.y;
        }
        const goal=ai.target;
        // Остаёмся на маршруте, пока не освободится весь прямой отрезок.
        if (ai.detour && this.rt.gameTime>=ai.nextCheck) {
            ai.nextCheck=this.rt.gameTime+0.2;
            if(this.map.straight(e,goal)) ai.detour=false;
        }
        if(dist2(e,goal)<4) {ai.speed=0;return;}
        ai.speed=Math.min(ai.patrol?WALK_SPEED:e.instVars.MoveSpeed,ai.speed+1000*dt);
        // Шаг до 3 пикселей даже при падении FPS.
        let travel=ai.speed*dt;
        while(travel>0.0001) {
            const amount=Math.min(MOVE_STEP,travel);
            travel-=amount;
            const dest=ai.detour ? this.map.waypoint(e,goal) : goal;
            const neighbours=crowd.near(e.x,e.y,e);
            let wall=false, occupied=false;
            const attempt=(dx,dy)=>{
                const length=Math.hypot(dx,dy);
                if(length<0.01) return false;
                const scale=Math.min(1,amount/length);
                dx*=scale;
                dy*=scale;
                let fraction=contactFraction(e,dx,dy,hero,HERO_SPACING);
                for(const b of neighbours)
                    fraction=Math.min(fraction,contactFraction(e,dx,dy,b,ENEMY_SPACING));
                occupied=fraction<1;
                if(fraction<1e-6) return false;
                const x=e.x+dx*fraction,y=e.y+dy*fraction;
                if(!this.map.free(x,y)) {wall=true;return false;}
                crowd.move(e,x,y);
                return true;
            };
            let moved=attempt(dest.x-e.x,dest.y-e.y);
            if(!moved && wall && !occupied) {
                ai.detour=true;
                ai.nextCheck=this.rt.gameTime+0.2;
                const n=this.map.waypoint(e,goal);
                const dx=n.x-e.x,dy=n.y-e.y;
                moved=attempt(dx,dy) || (!occupied && attempt(dx,0)) || (!occupied && attempt(0,dy));
            }
            if(!moved || occupied) {ai.speed=0;break;}
        }
        const aim=Math.atan2(goal.y-e.y,goal.x-e.x), delta=aim-e.angle;
        const limit=dt*200*Math.PI/180;
        e.angle+=clamp(Math.atan2(Math.sin(delta),Math.cos(delta)),-limit,limit);
    }

    shots() {
        const o=this.rt.objects;
        const floor=o.Tilemap.getFirstInstance(), props=o.Tilemap2.getFirstInstance();
        for(const shot of o.KetchupShot.getAllInstances()) {
            // Пропущенный выстрел не должен бесконечно лететь за пределами уровня.
            const x=shot.x,y=shot.y;
            const end=x < -22 || y < -22 || x>this.map.width+22 || y>this.map.height+22;
            if(end || shot.testOverlap(floor) || shot.testOverlap(props)) shot.destroy();
        }
    }

    tick() {
        if(!this.active) return;
        const o=this.rt.objects;
        const player=o.player.getFirstInstance(),body=o.PlayerBody.getFirstInstance();
        if(!player || !body) return;
        const enemies=o.enemy.getAllInstances();
        const crowd=new Crowd(enemies);
        const x0=this.playerPosition.x,y0=this.playerPosition.y;
        this.movePlayer(body,crowd);
        if(this.safeUntil===null && sq(body.x-x0)+sq(body.y-y0)>1e-8)
            this.safeUntil=this.rt.gameTime+5;
        const protectedStart=this.protectedStart();
        this.syncHero();
        this.mustard.update(player);
        this.shots();
        const live=new Set(enemies.map(e=>e.uid));
        for(const uid of this.minds.keys()) if(!live.has(uid)) this.minds.delete(uid);
        for(const uid of this.contacts.keys()) if(!live.has(uid)) this.contacts.delete(uid);
        const now=this.rt.gameTime;
        player.instVars.ContactDamage=0;
        this.pushEnemies(enemies,crowd,body,this.rt.dt);
        for(const e of enemies) {
            if(e.instVars.health<=0) continue;
            const ai=this.minds.get(e.uid);
            const contact=this.contacts.get(e.uid);
            // Во время полёта и оглушения противник остаётся препятствием,
            // но не преследует героя и не наносит контактный урон.
            const disabled=ai?.push || now+1e-8<(ai?.stunnedUntil ?? 0);
            if(disabled) {
                if(contact) this.contacts.delete(e.uid);
            } else if(ai && !this.displaced.has(e.uid) && (!contact || now>=contact.recoverUntil)) {
                if(ai.seen==null || now-ai.seen>1.5) this.patrolGoal(e,ai,now);
                if(ai.target) this.steer(e,ai,crowd,body,Math.min(this.rt.dt,0.1));
            }
            const distance=dist2(e,body);
            if(!protectedStart && !disabled && distance<=sq(HIT_DISTANCE) && (!contact || (!contact.touching && now>=contact.recoverUntil))) {
                player.instVars.ContactDamage++;
                this.contacts.set(e.uid,{touching:true,recoverUntil:now+ATTACK_RECOVERY});
                if(ai) ai.speed=0;
            } else if(contact && distance>sq(RELEASE_DISTANCE)) {
                if(now>=contact.recoverUntil) this.contacts.delete(e.uid);
                else contact.touching=false;
            }
            if(e.instVars.health<5) {
                const bar=this.rt.getInstanceByUid(e.instVars.HealthbarUID);
                if(bar && bar.isVisible) bar.setPosition(e.x-25,e.y-40);
            }
        }
        this.map.probe.setPosition(-80,-80);
    }
}

let level=null;

// Одно сохранение на проект. К снимку Construct добавляем состояние игровых скриптов.
const SLOT='meal.session.1.3';
const ui = {
    mode:'idle', rt:null, cache:null, until:0, hidden:[], eggTracks:new Map(), message:'',
    get(name) { return this.rt.objects[name].getFirstInstance(); },
    hover(inst,pad=0) {
        if(!inst?.isVisible) return false;
        const [x,y]=this.rt.mouse.getMousePosition(inst.layer.name);
        return Math.abs(x-inst.x)<=inst.width/2+pad && Math.abs(y-inst.y)<=inst.height/2+pad;
    },
    // Границы слоёв Photoshop. Свечение вокруг букв в область клика не входит.
    plateButton() {
        const art=this.get('PauseArt');
        if(!art?.isVisible)return null;
        const [mx,my]=this.rt.mouse.getMousePosition(art.layer.name);
        const x=(mx-art.x)*1075/art.width+537.5, y=(my-art.y)*757/art.height+378.5;
        // Обе надписи выгнуты. Разделитель проходит по просвету между ними.
        const line=Math.min(426,420+(x-395)*0.12,428-(x-500)*0.32);
        if(x>=374 && x<=576 && y>=359 && y<=414 && y<line)return 'PausePlay';
        if(x>=375 && x<=624 && y>=401 && y<=477 && y>=line)return 'PauseHome';
        return null;
    },
    // Общий блик для всех кнопок. Реальное игровое время идёт и при timeScale=0.
    glimmer(key) {
        const target=key && this.get(key);
        if(!target?.isVisible) {
            if(this.lastButton!==null) {
                for(const light of this.rt.objects.MenuGlimmer.getAllInstances())light.isVisible=false;
            }
            this.lastButton=null;
            return;
        }
        const now=this.rt.wallTime;
        if(this.lastButton!==key || now<this.litAt) {
            this.lastButton=key;
            this.litAt=now;
        }
        const t=now-this.litAt;
        const wave=0.5-0.5*Math.cos((t+0.18)*Math.PI*2/1.32);
        const title=key==='StartButton'||key==='MenuContinue';
        const peak=key==='PausePlay'||key==='PauseHome'?0.88:0.44;
        // В меню два одинаковых блика. При сумме трёх золотых отпечатков
        // даже синий канал (87) достигает белого, не меняя контур букв.
        const strength=title?0.045+0.955*wave:peak*(0.32+0.68*wave);
        const opacity=Math.min(1,t/0.11)*strength;
        const idx=['StartButton','MenuContinue','PausePlay','PauseHome','RestartButton','PauseIcon'].indexOf(key);
        for(const light of this.rt.objects.MenuGlimmer.getAllInstances()){
            if(!light.isVisible || light.animationFrame!==idx){
                light.blendMode='additive';
                light.animationFrame=idx;
                light.width=target.width;
                light.height=target.height;
            }
            light.setPosition(target.x,target.y);
            // Блик рисуется поверх меню. У значка паузы он проявляется вместе с уровнем.
            const reveal=key==='PauseIcon' ? 1-(this.get('LevelFade')?.opacity ?? 0) : 1;
            light.opacity=opacity*reveal;
            light.isVisible=true;
        }
    },
    defeat(rt) {
        this.rt=rt;
        this.glimmer(this.hover(this.get('RestartButton'))?'RestartButton':null);
    },
    // Плавно меняем уровень микса без остановки декодера или перезапуска трека.
    normalVolume:null, fade:null,
    audio(hold,instant=false) {
        const sound=this.rt.objects["Аудио"];
        if(!sound || !Number.isFinite(sound.masterVolume))return;
        if(this.normalVolume===null) {
            if(!hold)return;
            this.normalVolume=sound.masterVolume;
        }
        const dest=this.normalVolume*(hold?0.30:1);
        if(instant || sound.masterVolume===dest) {
            sound.masterVolume=dest;
            this.fade=null;
            if(!hold)this.normalVolume=null;
            return;
        }
        this.fade={from:sound.masterVolume,to:dest,start:this.rt.wallTime,
            duration:hold?0.5:0.65,hold};
    },
    updateAudio() {
        const f=this.fade;
        if(!f)return;
        const u=clamp((this.rt.wallTime-f.start)/f.duration,0,1);
        const smooth=u*u*(3-2*u);
        this.rt.objects["Аудио"].masterVolume=u===1?f.to:f.from+(f.to-f.from)*smooth;
        if(u===1) {
            this.fade=null;
            if(!f.hold)this.normalVolume=null;
        }
    },
    lock(hold) {
        this.rt.timeScale=hold?0:1;
        this.get('player').instVars.ContactDamage=0;
        this.get('ExitFade').instVars.Paused=hold;
        this.audio(hold);
        if(hold) {
            this.hidden=[];
            for(const b of this.rt.objects.EnemyHealth.getAllInstances()) {
                if(b.isVisible) {this.hidden.push(b.uid); b.isVisible=false;}
            }
        } else {
            for(const uid of this.hidden) {
                const b=this.rt.getInstanceByUid(uid);
                if(b) b.isVisible=true;
            }
            this.hidden=[];
        }
    },
    gameplay(rt) {
        this.rt=rt;
        this.mode='play';
        this.message='';
        this.eggTracks.clear();
        this.hidden=[];
        rt.timeScale=1;
        this.draw();
    },
    pause() {
        if(!level?.active || this.mode!=='play')return;
        this.mode='pause';
        this.lock(true);
        this.draw();
    },
    escape() {
        if(this.mode==='play')this.pause();
        else if(this.mode==='pause')this.countdown();
    },
    countdown() {
        this.message='';
        this.mode='count';
        this.until=this.rt.wallTime+3;
        this.draw();
    },
    left() {
        const gate=this.get('ExitFade');
        gate.instVars.Fire=false;
        if(!level?.active)return;
        if(this.mode==='play') {
            if(this.hover(this.get('PauseIcon'),6)) this.pause();
            else gate.instVars.Fire=true;
        } else if(this.mode==='pause') {
            const button=this.plateButton();
            if(button==='PausePlay') this.countdown();
            else if(button==='PauseHome') this.saveAndExit();
        }
    },
    draw() {
        const frame=this.get('PauseArt');
        if(!frame)return;
        const v=frame.layer.getViewport(),cx=(v.left+v.right)/2,cy=(v.top+v.bottom)/2;
        const shown=this.mode==='pause'||this.mode==='saving';
        const playing=this.mode==='play',counting=this.mode==='count';
        const place=(name,visible,x,y)=>{
            const item=this.get(name);
            item.isVisible=visible;
            if(visible)item.setPosition(x,y);
            return item;
        };
        const icon=place('PauseIcon',playing,v.right-26,v.top+26);
        if(playing)icon.opacity=1;
        const eggs=this.rt.objects.LifeEgg.getAllInstances();
        if(playing || counting) {
            const hp=this.get('player')?.instVars.Health??0;
            const phases=eggFrames(hp);
            for(const egg of eggs) {
                const i=egg.instVars.Index;
                egg.isVisible=true;
                egg.setPosition(v.left+21+29*i,v.top+21);
                const phase=phases[i];
                const f=eggFrameAt(this.eggTracks,i,phase,this.rt.gameTime);
                if(egg.animationFrame!==f)egg.animationFrame=f;
            }
        } else for(const egg of eggs)egg.isVisible=false;
        frame.isVisible=shown;
        if(shown)frame.setPosition(cx,cy);
        const scale=frame.height/757;
        place('PausePlay',shown,cx+(475-537.5)*scale,cy+(386.5-378.5)*scale);
        place('PauseHome',shown,cx+(499.5-537.5)*scale,cy+(439-378.5)*scale);
        this.glimmer(this.mode==='pause'?this.plateButton():playing&&this.hover(icon,6)?'PauseIcon':null);
        const clock=place('PauseCount',counting,cx,cy);
        if(counting)clock.animationFrame=clamp(Math.ceil(this.until-this.rt.wallTime)-1,0,2);
        const msg=place('PauseStatus',shown && !!this.message,cx-240,cy+142);
        if(msg.isVisible)msg.text=this.message;
    },
    tick() {
        if(!level?.active)return;
        this.updateAudio();
        if(this.mode==='count'&&this.rt.wallTime+1e-8>=this.until) {
            this.mode='play';
            this.lock(false);
        }
        if(this.mode==='play' && this.rt.dt>0)level.tick();
        this.draw();
    },
    finish() {
        this.audio(false,true);
        this.mode='end';
        this.draw();
    },
    async saveAndExit() {
        if(this.mode!=='pause')return;
        this.mode='saving';
        this.message='Сохранение…';
        this.draw();
        const rt=this.rt;
        try {
            const state={round:1, normalVolume:this.normalVolume, minds:[...level.minds],contacts:[...level.contacts],
                position:level.playerPosition,camera:level.camera,safeUntil:level.safeUntil,
                hidden:this.hidden,eggTracks:[...this.eggTracks],
                cooldown:MUSTARD.cooldown,readyAt:level.mustard.readyAt,started:level.mustard.started};
            const game=await rt.saveToJSONString();
            if(!game)throw Error('Нет снимка игры');
            const snapshot=JSON.stringify({game,state});
            await rt.storage.setItem(SLOT,snapshot);
            this.cache=snapshot;
            this.mode='leaving';
            rt.goToLayout('Layout 2');
        } catch(error) {
            this.mode='pause';
            this.message='Не удалось сохранить. Повтори попытку.';
            this.draw();
            console.error(error);
        }
    },
    async menu(rt) {
        this.rt=rt;
        this.mode='menu';
        rt.timeScale=1;
        this.audio(false,true);
        level=null;
        this.get('MenuContinue').isVisible=false;
        try{
            const data=this.cache || await rt.storage.getItem(SLOT);
            if(this.mode!=='menu')return;
            if(data) {
                const record=JSON.parse(data);
                if(!record.game || ![1,2].includes(record.state?.round))return;
                this.cache=data;
                this.get('MenuContinue').isVisible=true;
            }
        }catch(e){console.warn('Сохранение недоступно',e);}
    },
    menuTick() {
        if(this.mode!=='menu')return;
        const key=['StartButton','MenuContinue'].find(name=>this.hover(this.get(name)));
        this.glimmer(key);
    },
    newGame() {
        this.glimmer(null);
        this.mode='starting';
        this.get('MenuContinue').isVisible=false;
        this.cache=null;
        this.rt.storage.removeItem(SLOT).catch(e=>console.warn('Предыдущее сохранение',e));
    },
    async load() {
        if(this.mode!=='menu'||!this.cache||!this.get('MenuContinue').isVisible)return;
        const rt=this.rt;
        this.glimmer(null);
        this.mode='loading';
        this.get('StartButton').instVars.starting=true;
        try {
            const {game,state}=JSON.parse(this.cache);
            const menuVolume=rt.objects['Аудио'].masterVolume;
            await rt.loadFromJSONString(game);
            rt.timeScale=0;
            level=new Level(rt,state);
            this.eggTracks=new Map(state.eggTracks);
            if(!state.eggTracks) {
                // Старая сессия: восстановить состояние без повторной анимации урона.
                const phases=eggFrames(this.get('player').instVars.Health);
                phases.forEach((phase,i)=>{
                    if(phase) this.eggTracks.set(i,{phase,from:EGG_END[phase],at:rt.gameTime});
                });
            }
            this.hidden=state.hidden;
            this.get('ExitFade').instVars.Paused=true;
            this.get('ExitFade').instVars.Fire=false;
            this.normalVolume=state.normalVolume??menuVolume??1;
            this.audio(true,true);
            this.countdown();
        } catch(error) {
            console.error('Ошибка загрузки',error);
            this.audio(false,true);
            if(rt.layout.name==='Layout 2'){
                this.mode='menu';
                this.get('StartButton').instVars.starting=false;
                const msg=this.get('MenuStatus');
                msg.text='Не удалось загрузить игру';
                msg.isVisible=true;
            } else rt.goToLayout('Layout 2');
        }
    }
};

// Только короткие вызовы из листа событий. Никаких внешних зависимостей.
globalThis.MealMaze={
    start(runtime) {
        if(ui.mode==='loading')return;
        level=new Level(runtime);
        ui.gameplay(runtime);
    },
    left() { ui.left(); },
    escape() { ui.escape(); },
    menu(runtime) { ui.menu(runtime); },
    menuTick() { ui.menuTick(); },
    defeat(runtime) { ui.defeat(runtime); },
    load() { ui.load(); },
    tick() { ui.tick(); },
    spawn() { level?.spawn(); },
    see(list) { level?.see(list); },
    dropKetchup(list) { level?.dropKetchup(list); },
    newGame() { ui.newGame(); },
    swing() {
        if(ui.mode!=='play'||!level?.active || !level.mustard) return;
        const hero=level.rt.objects.player.getFirstInstance();
        if(hero) level.mustard.attack(hero,level.map.probe,level.minds);
    },
    showBars(list) { for(const e of list) showEnemyHP(level.rt,e); },
    finish() {
        if(!level) return;
        level.active=false;
        ui.finish();
        level.mustard.hide();
    },
    eggFrames
};


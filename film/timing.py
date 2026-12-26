# When each moment of the scene happens in the finished film. (scene time where a stretch ends, seconds it lasts)
# Long stretches are lines being read, at about 110 words a minute. Short ones are camera moves and changes.
import numpy as np, json
S=[(1.77,4),(2.3,.6),(3.77,5.5),(4.3,.6),(5.7,6),(6.75,1.4),(7.72,3.2),(8.35,.8),(10.2,6.5),(11.5,1.6),(12.32,3.2),(14.0,1.9),(14.8,6.5),(15.9,1.5),(16.72,4),(17.4,.8),(19.4,8),(20.6,1.6),(21.62,3.2),(22.9,1.6),(25.22,4.5),(27.4,2.6),(29.15,8),(29.8,.8),(29.92,3),(32.05,6),(33.3,6),(34.15,1.2),(34.88,3),(35.05,.4),(36.2,3.5),(36.7,.8),(37.4,2.5),(39.65,2.6),(40.87,5),(41.9,1.2),(45,7)]
f=np.array([0]+[a for a,_ in S]);o=np.concatenate([[0],np.cumsum([b for _,b in S])]);TOTAL=float(o[-1])
h=np.diff(o);d=np.diff(f)/h;m=np.empty(len(f));m[0],m[-1]=d[0],d[-1]
w1=2*h[1:]+h[:-1];w2=h[1:]+2*h[:-1];m[1:-1]=(w1+w2)/(w1/d[:-1]+w2/d[1:]) # smooth and never backwards
def scene(x):
    x=np.clip(x,0,TOTAL);i=np.clip(np.searchsorted(o,x,'right')-1,0,len(h)-1);u=(x-o[i])/h[i];u2=u*u;u3=u2*u
    return (2*u3-3*u2+1)*f[i]+(u3-2*u2+u)*h[i]*m[i]+(3*u2-2*u3)*f[i+1]+(u3-u2)*h[i]*m[i+1]
_x=np.linspace(0,TOTAL,400001);_y=np.maximum.accumulate(scene(_x))
def out(t):return np.interp(t,_y,_x)
if __name__=='__main__':
    n=round(TOTAL*30);json.dump([round(float(v),5) for v in scene(np.arange(n)/30)],open('work/times.json','w'));print(n,'frames',TOTAL,'s')

package app.lovable.multicampov;

public final class DirectPreviewGeometryHostTest {
    private static void check(boolean ok,String msg){if(!ok)throw new AssertionError(msg);}
    private static void near(double actual,double expected){check(Math.abs(actual-expected)<.00001,"expected "+expected+" got "+actual);}
    public static void main(String[] args){
        int[][] viewports={{800,1200},{1280,800},{280,640},{1920,1080},{600,600},{1080,1920}};
        for(int[] viewport:viewports){
            int w=viewport[0],h=viewport[1];
            DirectPreviewGeometry g=DirectPreviewGeometry.cover(w,h,1920,1080);
            check(g!=null,"valid viewport");
            near(g.renderedWidth/g.renderedHeight,1920.0/1080);
            check(g.renderedWidth>=w-.00001&&g.renderedHeight>=h-.00001,"covers view");
            near(g.scaleX,g.renderedWidth/w);near(g.scaleY,g.renderedHeight/h);
            float[] center=g.mapTap(w/2.0,h/2.0,w,h);
            near(center[0],.5);near(center[1],.5);
            float[] edge=g.mapTap(0,0,w,h);
            near(edge[0],-g.left/g.renderedWidth);near(edge[1],-g.top/g.renderedHeight);
            check(g.mapTap(-1,0,w,h)==null&&g.mapTap(Double.NaN,0,w,h)==null,"invalid touch");
        }
        DirectPreviewGeometry portrait=DirectPreviewGeometry.cover(640,280,1080,1920);
        near(portrait.renderedWidth/portrait.renderedHeight,1080.0/1920);
        check(portrait.mapTap(320,0,640,280)[1]>0,"vertical center crop");
        check(DirectPreviewGeometry.cover(0,600,1920,1080)==null,"zero viewport");
        check(DirectPreviewGeometry.cover(600,800,0,1080)==null,"zero buffer");
        System.out.println("DirectPreviewGeometry: portrait, landscape, fold and touch scenarios passed");
    }
}

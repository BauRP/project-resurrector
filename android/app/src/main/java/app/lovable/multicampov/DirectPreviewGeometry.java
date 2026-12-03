package app.lovable.multicampov;

/** Centered aspect-preserving cover of an actual Camera2 buffer.
 * No Android dependencies: the exact production geometry runs on host JVM.
 * Coordinates are in the unrotated displayed stream, as before; no guessed
 * sensor orientation or device branding. */
public final class DirectPreviewGeometry {
    public final double renderedWidth, renderedHeight, left, top;
    public final float scaleX, scaleY;
    private DirectPreviewGeometry(int width,int height,int sourceWidth,int sourceHeight) {
        double scale=Math.max((double)width/sourceWidth,(double)height/sourceHeight);
        renderedWidth=sourceWidth*scale;
        renderedHeight=sourceHeight*scale;
        left=(width-renderedWidth)/2.0;
        top=(height-renderedHeight)/2.0;
        scaleX=(float)(renderedWidth/width);
        scaleY=(float)(renderedHeight/height);
    }
    public static DirectPreviewGeometry cover(int width,int height,int sourceWidth,int sourceHeight) {
        if(width<=0||height<=0||sourceWidth<=0||sourceHeight<=0)return null;
        DirectPreviewGeometry result=new DirectPreviewGeometry(width,height,sourceWidth,sourceHeight);
        return Float.isFinite(result.scaleX)&&Float.isFinite(result.scaleY)?result:null;
    }
    /** Invert the same center-crop transform used by TextureView. */
    public float[] mapTap(double x,double y,int viewWidth,int viewHeight) {
        if(!Double.isFinite(x)||!Double.isFinite(y)||viewWidth<=0||viewHeight<=0||
            x<0||x>viewWidth||y<0||y>viewHeight)return null;
        double nx=(x-left)/renderedWidth,ny=(y-top)/renderedHeight;
        if(!Double.isFinite(nx)||!Double.isFinite(ny)||nx<0||nx>1||ny<0||ny>1)return null;
        return new float[]{(float)nx,(float)ny};
    }
}

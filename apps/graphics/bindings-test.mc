// Run with minic-gui bindings-test.mc --test
int main() {
    int color = RGB(1, 2, 3);
    int x = PolarX(120, 900);
    int y = PolarY(100, 0);
    print(color);
    print(x);
    print(y);
    if (color != 66051 || x != 120 || y != -100 || 20 + RGB(0, 0, 5) != 25) {
        return 1;
    }
    return 0;
}

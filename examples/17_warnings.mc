// 以下函数用于检查诊断，入口不会调用它们
int risk(int n) {
    int a[3];
    int index = 1 + 2;
    print(a[index]);
    return n / (4 - 4);
}

int repeat(int n) {
    return repeat(n + 1);
}

int main() {
    int unused = 9;
    int value = 1;
    value = 7;
    if (true) {
        int value = 2;
        print(value);
    } else {
        print(0);
    }
    print(value);
    return value;
}

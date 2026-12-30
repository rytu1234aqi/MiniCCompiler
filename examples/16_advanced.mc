// 选择 O3，再打开三地址码的逐阶段回放
int square(int v) {
    return v * v;
}

int kernel(int a, int b, int n) {
    int x = a + b;
    int copy = x;
    int twice = (a + b) + copy;
    int sum;
    if (n > 0) {
        sum = (a + b) + twice;
    } else {
        sum = 1;
    }
    for (int i = 0; i < n; ++i) {
        sum += a * b;
        sum += i * 8;
    }
    return sum;
}

int main() {
    int bias = 10;
    int result = kernel(3, 5, 100);
    print(bias + 2);
    print(square(3));
    print(result);
    return result;
}

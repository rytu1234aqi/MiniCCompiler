// 跨递归调用保存寄存器。返回时通过数组引用写入前缀和
int accumulate(int data[], int n) {
    if (n == 0) return 0;
    int value = data[n - 1];
    int prefix = accumulate(data, n - 1);
    data[n - 1] = prefix + value;
    return data[n - 1];
}

int main() {
    int values[] = {2, 3, 5, 7};
    int answer = accumulate(values, 4);
    print(values[2]);
    print(answer);
    return answer;
}
